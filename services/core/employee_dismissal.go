package main

import (
	"context"
	"github.com/google/uuid"
	"neiroot/internal/contracts"
	"neiroot/internal/platform"
	app "neiroot/services/core/internal/modules/ecosystem/application"
	settings "neiroot/services/core/internal/modules/settings/application"
	"neiroot/services/core/internal/modules/settings/domain"
	"net/http"
	"unicode/utf8"
)

func (h employeeWorkspaceHTTP) dismissEmployee(w http.ResponseWriter, r *http.Request, s employeeSession) (any, error) {
	var input contracts.WorkDismiss
	if err := platform.Decode(w, r, &input); err != nil {
		return nil, err
	}
	key := r.Header.Get("Idempotency-Key")
	if input.PeriodId == uuid.Nil || utf8.RuneCountInString(key) < 16 || utf8.RuneCountInString(key) > 100 {
		return nil, platform.Fail(422, "invalid_dismissal", "Укажите период работы и ключ команды.")
	}
	if err := s.settings.CheckMutation(); err != nil {
		return nil, err
	}
	d := app.Dismissal{Tenant: s.tenant, Actor: s.actor.Subject, Employee: s.employee, Period: input.PeriodId.String(), Key: key}
	var id uuid.UUID
	err := s.workspace.DB.Within(r.Context(), s.tenant, func(ctx context.Context) error {
		// Stabilize the department tree used to resolve the actor's current rights.
		if err := s.repo.CatalogLock(ctx, s.tenant, "", true); err != nil {
			return err
		}
		if err := s.repo.Lock(ctx, s.tenant, "dismiss:"+d.Actor+":"+key); err != nil {
			return err
		}
		if err := s.repo.Lock(ctx, s.tenant, "assign:"+s.employee); err != nil {
			return err
		}
		if err := s.repo.LockEmploymentFacts(ctx); err != nil {
			return err
		}
		if err := s.members.LockWorkAccess(ctx); err != nil {
			return err
		}
		rights, err := (settings.WorkAccess{Membership: s.members, Participation: s.repo}).ForSubject(ctx, s.tenant, d.Actor)
		if err != nil {
			return err
		}
		if len(rights.Sources("dismiss", nil)) == 0 {
			return platform.Fail(403, "dismiss_forbidden", "Нет права увольнять сотрудников.")
		}
		grants, err := s.members.Grants(ctx, s.tenant, []string{s.employee})
		if err != nil {
			return err
		}
		target, ok := grants[s.employee]
		if !ok {
			return platform.Fail(404, "employee_not_found", "Сотрудник не найден.")
		}
		owner, err := s.repo.Owns(ctx, s.tenant, s.members.Issuer, target.Subject)
		if err != nil {
			return err
		}
		period, err := s.members.PeriodAccess(ctx, s.tenant, s.employee, app.EmploymentFacts{Period: d.Period}, domain.AssignmentAccess{})
		if err != nil {
			return err
		}
		if owner || target.Subject == d.Actor || (!rights.Owner && (target.Role == domain.Admin || period.Role == domain.Admin)) {
			return platform.Fail(403, "dismiss_forbidden", "Нельзя уволить этого сотрудника.")
		}
		id, err = app.CompleteDismissal(ctx, d, s.repo, &s.members)
		return err
	})
	return contracts.WorkOperation{Kind: contracts.WorkOperationKindDismissal, OperationId: id, State: contracts.WorkOperationStateCompleted, Version: 1, AllowedActions: []string{}}, err
}
