package main

import (
	"context"
	"github.com/google/uuid"
	settings "neiroot/services/core/internal/modules/settings/application"
	"net/http"

	"neiroot/internal/contracts"
	"neiroot/internal/platform"
	app "neiroot/services/core/internal/modules/ecosystem/application"
)

func (h employeeWorkspaceHTTP) correctPendingName(w http.ResponseWriter, r *http.Request, s employeeSession) (any, error) {
	var input contracts.PendingEmployeeNameCorrection
	if err := platform.Decode(w, r, &input); err != nil {
		return nil, err
	}
	ctx, key := r.Context(), r.Header.Get("Idempotency-Key")
	if input.Phone == nil && input.Email == nil {
		return s.correctProfile(ctx, key, input)
	}
	var result contracts.WorkCorrected
	err := h.workspaces.WithinInvitationBatch(ctx, s.tenant, s.employee, "", nil, func(b *batch) error {
		if b == nil {
			var err error
			result, err = s.correctProfile(ctx, key, input)
			return err
		}
		g := batchContext{h, b}
		return g.withMembers(ctx, true, false, func(ms []batchMember) error {
			found := false
			for _, m := range ms {
				if m.s.tenant == s.tenant && m.ref.Employee == s.employee && m.ref.Period == input.PeriodId.String() && m.state != "accepted" && m.state != "closed" {
					found = true
				}
			}
			if !found {
				return changed()
			}
			replaced := false
			for i := range ms {
				m := &ms[i]
				if m.state == "closed" || m.state == "accepted" {
					continue
				}
				local := input
				local.PeriodId = uuid.MustParse(m.ref.Period)
				if m.s.tenant != s.tenant {
					local.FirstName = nil
					local.LastName = nil
					local.MiddleName = nil
				}
				corrected, err := m.s.correctProfile(m.tx, key, local)
				if err != nil {
					return err
				}
				if m.s.tenant == s.tenant {
					result = corrected
				}
				if corrected.InvitationReplaced {
					if err = m.read(); err != nil {
						return err
					}
					m.ref.Invitation = m.inv.ID
					replaced = true
				}
			}
			if replaced {
				if b.LastCommand != "contact:"+key {
					if err := g.rotate(); err != nil {
						return err
					}
					b.LastCommand = "contact:" + key
				}
				link, err := g.url()
				if err != nil {
					return err
				}
				result.InvitationReplaced = true
				result.InvitationUrl = &link
			}
			return nil
		})
	})
	return result, err
}
func (s employeeSession) correctProfile(ctx context.Context, key string, input contracts.PendingEmployeeNameCorrection) (contracts.WorkCorrected, error) {
	correction := app.PendingNameCorrection{ReplaceContactInvitation: s.replaceContactInvitation, ReplacementURL: s.replacementURL, Tx: s.workspace.DB, Repo: &s.repo, Access: s.settings, LockGrant: s.members.LockGrant, Authorize: s.settings.AuthorizeInvitationAccess}
	return correction.Execute(ctx, s.tenant, s.workspace.Name, s.employee, s.actor.Subject, key, input)
}

func (s employeeSession) replaceContactInvitation(ctx context.Context, tenant, employee, period string, active bool) (string, error) {
	registration, err := s.members.Registration(ctx, settings.Invitation{TenantID: tenant, EmployeeID: employee})
	if err != nil {
		return "", err
	}
	if registration.OperationID != "" {
		return "", platform.Fail(409, "registration_started", "Регистрация по приглашению уже началась.")
	}
	if !active {
		return "", nil
	}
	if _, err := s.settings.Issue(ctx, tenant, employee); err != nil {
		return "", err
	}
	inv, err := s.members.CurrentInvitation(ctx, tenant, employee)
	if err != nil {
		return "", err
	}
	return inv.ID, s.members.BindInvitationPeriod(ctx, tenant, inv.ID, period)
}
func (s employeeSession) replacementURL(ctx context.Context, tenant, employee, id string) (string, error) {
	inv, err := s.members.CurrentInvitation(ctx, tenant, employee)
	if err != nil {
		return "", err
	}
	if inv.ID != id || inv.Revoked || inv.AcceptedBy != "" {
		return "", platform.Fail(409, "invitation_changed", "Приглашение изменилось. Обновите карточку.")
	}
	url, err := s.settings.ExistingEmployeeInvitation(ctx, tenant, employee)
	if err == nil && url == "" {
		return "", platform.Fail(409, "invitation_changed", "Приглашение изменилось. Обновите карточку.")
	}
	return url, err
}
