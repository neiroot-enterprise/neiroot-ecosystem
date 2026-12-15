package main

import (
	"context"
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
	correction := app.PendingNameCorrection{ReplaceContactInvitation: s.replaceContactInvitation, ReplacementURL: s.replacementURL, Tx: s.workspace.DB, Repo: &s.repo, Access: s.settings, LockGrant: s.members.LockGrant, Authorize: s.settings.AuthorizeInvitationAccess}
	return correction.Execute(r.Context(), s.tenant, s.workspace.Name, s.employee, s.actor.Subject, r.Header.Get("Idempotency-Key"), input)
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
