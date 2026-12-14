package main

import (
	"context"

	settings "neiroot/services/core/internal/modules/settings/application"

	"neiroot/internal/contracts"
	"neiroot/internal/platform"
)

func (s employeeSession) readEmployee(ctx context.Context) (contracts.Employee, error) {
	var item contracts.Employee
	err := s.workspace.DB.Within(ctx, s.tenant, func(ctx context.Context) error {
		var err error
		item, err = s.employees.Get(ctx, s.actor.Subject, s.tenant, s.employee)
		if err != nil || item.AccessState != "pending" {
			return err
		}
		awaitsSource, err := s.repo.AwaitsSourceAccount(ctx, s.tenant, s.employee)
		if awaitsSource {
			item.InvitationState = "awaiting_source"
		}
		return err
	})
	return item, err
}

func (s employeeSession) reissueEmployeeInvitation(ctx context.Context, expectedPeriod, key string) (contracts.InvitationLink, error) {
	var result contracts.InvitationLink
	err := s.workspace.DB.Within(ctx, s.tenant, func(ctx context.Context) error {
		if _, err := s.authorizeHire(ctx, s.actor.Subject, false); err != nil {
			return err
		}
		period, err := s.repo.OpenPeriod(ctx, s.tenant, s.employee)
		if err != nil {
			return err
		}
		if period != expectedPeriod {
			return platform.Fail(409, "period_changed", "Период работы сотрудника изменился.")
		}
		awaitsSource, err := s.repo.AwaitsSourceAccount(ctx, s.tenant, s.employee)
		if err != nil {
			return err
		}
		if awaitsSource {
			return platform.Fail(409, "source_invitation_required", "Сотрудник подключится по приглашению из исходной карточки.")
		}
		fingerprint := "issue-invitation:" + s.employee + ":" + period
		if key != "" {
			var saved string
			found, err := s.repo.ReadEmploymentCommand(ctx, s.tenant, s.actor.Subject, key, fingerprint, &saved)
			if err != nil {
				return err
			}
			if found {
				result, err = s.savedInvitationLink(ctx, saved)
				return err
			}
		}
		if _, err = s.settings.Issue(ctx, s.tenant, s.employee); err != nil {
			return err
		}
		if err = s.employees.Pending(ctx, s.tenant, s.employee); err != nil {
			return err
		}
		inv, err := s.members.CurrentInvitation(ctx, s.tenant, s.employee)
		if err != nil {
			return err
		}
		if period != "" {
			if err = s.members.BindInvitationPeriod(ctx, s.tenant, inv.ID, period); err != nil {
				return err
			}
		}
		result = contracts.InvitationLink{InvitationURL: platform.EmployeeInvitationURL(s.settings.PublicURL, true, s.tenant, inv.Token), ExpiresAt: &inv.ExpiresAt}
		if key != "" {
			return s.repo.SaveEmploymentCommand(ctx, s.tenant, s.actor.Subject, key, "issue_invitation", fingerprint, inv.ID)
		}

		return nil
	})
	return result, err
}

func (s employeeSession) authorizeHire(ctx context.Context, actor string, legacyAdmin bool) (bool, error) {
	if err := s.settings.CheckMutation(); err != nil {
		return false, err
	}
	if err := s.repo.CatalogLock(ctx, s.tenant, "", true); err != nil {
		return false, err
	}
	if err := s.repo.LockEmploymentFacts(ctx); err != nil {
		return false, err
	}
	if err := s.members.LockWorkAccess(ctx); err != nil {
		return false, err
	}
	access, err := (settings.WorkAccess{Membership: s.members, Participation: s.repo}).ForSubject(ctx, s.tenant, actor)
	if err != nil {
		return false, err
	}
	if len(access.Sources("hire", nil)) == 0 {
		if legacyAdmin {
			role, employee, err := s.members.Membership(ctx, s.tenant, actor)
			if err != nil {
				return false, err
			}
			if role == "admin" && !access.Suspended {
				history, err := s.repo.HasEmploymentHistory(ctx, s.tenant, employee)
				if err != nil {
					return false, err
				}
				if !history {
					return false, nil
				}
			}
		}
		return false, platform.Fail(403, "hire_forbidden", "Нет права принимать сотрудников.")
	}
	return access.Owner, nil
}

func (s employeeSession) savedInvitationLink(ctx context.Context, id string) (contracts.InvitationLink, error) {
	link, err := s.replacementURL(ctx, s.tenant, s.employee, id)
	if err != nil {
		return contracts.InvitationLink{}, err
	}
	inv, err := s.members.CurrentInvitation(ctx, s.tenant, s.employee)
	if err != nil {
		return contracts.InvitationLink{}, err
	}
	return contracts.InvitationLink{InvitationURL: link, ExpiresAt: &inv.ExpiresAt}, nil
}

func (s employeeSession) refreshEmployeeInvitation(ctx context.Context, period, key string) (any, error) {
	return s.withInvitationPeriod(ctx, period, func(ctx context.Context) (any, error) {
		if key == "" && period == "" {
			return s.invitation(ctx, true)
		}
		if len(key) < 16 || len(key) > 100 {
			return nil, platform.Fail(400, "idempotency_required", "Необходим ключ повторной отправки.")
		}
		fingerprint := "refresh-invitation:" + s.employee + ":" + period
		var saved string
		found, err := s.repo.ReadEmploymentCommand(ctx, s.tenant, s.actor.Subject, key, fingerprint, &saved)
		if err != nil {
			return nil, err
		}
		if found {
			return s.savedInvitationLink(ctx, saved)
		}
		inv, err := s.settings.RefreshInvitation(ctx, s.actor, s.tenant, s.employee)
		if err != nil {
			return nil, err
		}
		link := contracts.InvitationLink{InvitationURL: platform.EmployeeInvitationURL(s.settings.PublicURL, true, s.tenant, inv.Token), ExpiresAt: &inv.ExpiresAt}
		return link, s.repo.SaveEmploymentCommand(ctx, s.tenant, s.actor.Subject, key, "refresh_invitation", fingerprint, inv.ID)
	})
}

func (s employeeSession) revokeEmployeeInvitation(ctx context.Context, period, key string) (any, error) {
	return s.withInvitationPeriod(ctx, period, func(ctx context.Context) (any, error) {
		// The legacy request for a card without an employment period has no key.
		if key == "" && period == "" {
			return nil, s.settings.Revoke(ctx, s.actor, s.tenant, s.employee)
		}
		if len(key) < 16 || len(key) > 100 {
			return nil, platform.Fail(400, "idempotency_required", "Необходим ключ повторной отправки.")
		}
		fingerprint := "revoke-invitation:" + s.employee + ":" + period
		var receipt struct{}
		found, err := s.repo.ReadEmploymentCommand(ctx, s.tenant, s.actor.Subject, key, fingerprint, &receipt)
		if err != nil || found {
			return nil, err
		}
		if err := s.settings.Revoke(ctx, s.actor, s.tenant, s.employee); err != nil {
			return nil, err
		}
		return nil, s.repo.SaveEmploymentCommand(ctx, s.tenant, s.actor.Subject, key, "revoke_invitation", fingerprint, receipt)
	})
}

func (s employeeSession) withInvitationPeriod(ctx context.Context, expected string, action func(context.Context) (any, error)) (any, error) {
	var result any
	err := s.workspace.DB.Within(ctx, s.tenant, func(ctx context.Context) error {
		if _, err := s.authorizeHire(ctx, s.actor.Subject, true); err != nil {
			return err
		}
		if _, err := s.repo.Get(ctx, s.tenant, s.employee); err != nil {
			return err
		}
		period, err := s.repo.OpenPeriod(ctx, s.tenant, s.employee)
		if err != nil {
			return err
		}
		if period != expected {
			return platform.Fail(409, "period_changed", "Период работы сотрудника изменился.")
		}
		if period == "" {
			history, err := s.repo.HasEmploymentHistory(ctx, s.tenant, s.employee)
			if err != nil {
				return err
			}
			if history {
				return platform.Fail(409, "period_changed", "Период работы завершён.")
			}
		}
		result, err = action(ctx)
		return err
	})
	return result, err
}
