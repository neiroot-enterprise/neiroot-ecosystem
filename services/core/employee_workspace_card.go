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

func (s employeeSession) reissueEmployeeInvitation(ctx context.Context, expectedPeriod string) (contracts.InvitationLink, error) {
	var result contracts.InvitationLink
	err := s.workspace.DB.Within(ctx, s.tenant, func(ctx context.Context) error {
		if err := s.settings.CheckMutation(); err != nil {
			return err
		}
		if err := s.repo.CatalogLock(ctx, s.tenant, "", true); err != nil {
			return err
		}
		if err := s.repo.LockEmploymentFacts(ctx); err != nil {
			return err
		}
		if err := s.members.LockWorkAccess(ctx); err != nil {
			return err
		}
		access, err := (settings.WorkAccess{Membership: s.members, Participation: s.repo}).ForSubject(ctx, s.tenant, s.actor.Subject)
		if err != nil {
			return err
		}
		if len(access.Sources("hire", nil)) == 0 {
			return platform.Fail(403, "hire_forbidden", "Нет права принимать сотрудников.")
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
		return nil
	})
	return result, err
}
