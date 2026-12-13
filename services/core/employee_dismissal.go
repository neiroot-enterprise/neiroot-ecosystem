package main

import (
	"context"
	"errors"
	"github.com/google/uuid"
	"neiroot/internal/contracts"
	"neiroot/internal/platform"
	app "neiroot/services/core/internal/modules/ecosystem/application"
	settings "neiroot/services/core/internal/modules/settings/application"
	"neiroot/services/core/internal/modules/settings/domain"
	"net/http"
	"time"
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
	var out app.DismissalOutcome
	save := func(ctx context.Context) error {
		if err := s.lockDismissal(ctx, d); err != nil {
			return err
		}
		if err := s.authorizeDismissal(ctx, d); err != nil {
			return err
		}
		var err error
		out, err = app.CompleteDismissal(ctx, d, s.repo, &s.members)
		return err
	}
	err := s.workspace.DB.Within(r.Context(), s.tenant, save)
	if errors.Is(err, app.ErrTransferUnconfirmed) {
		select {
		case <-r.Context().Done():
			return nil, r.Context().Err()
		case <-time.After(300 * time.Millisecond):
		}
		d.WaitElapsed = true
		err = s.workspace.DB.Within(r.Context(), s.tenant, save)
	}
	result := contracts.WorkOperation{Kind: contracts.WorkOperationKindDismissal, OperationId: out.ID, State: contracts.WorkOperationState(out.State), Version: out.Version, AllowedActions: []string{}}
	if out.State == "awaiting_reconciliation" || out.State == "awaiting_decision" {
		suspended := true
		result.WorkAccessSuspended = &suspended
	}
	return result, err
}

func (s employeeSession) lockDismissal(ctx context.Context, d app.Dismissal) error {
	// Stabilize the department tree used to resolve the actor's current rights.
	if err := s.repo.CatalogLock(ctx, s.tenant, "", true); err != nil {
		return err
	}

	if err := s.repo.Lock(ctx, s.tenant, "assign:"+d.Employee); err != nil {
		return err
	}
	if err := s.repo.LockEmploymentFacts(ctx); err != nil {
		return err
	}
	if err := s.members.LockWorkAccess(ctx); err != nil {
		return err
	}
	return nil
}

func (s employeeSession) authorizeDismissal(ctx context.Context, d app.Dismissal) error {
	rights, err := (settings.WorkAccess{Membership: s.members, Participation: s.repo}).ForSubject(ctx, s.tenant, d.Actor)
	if err != nil {
		return err
	}
	if len(rights.Sources("dismiss", nil)) == 0 {
		return platform.Fail(403, "dismiss_forbidden", "Нет права увольнять сотрудников.")
	}
	grants, err := s.members.Grants(ctx, s.tenant, []string{d.Employee})
	if err != nil {
		return err
	}
	target, ok := grants[d.Employee]
	if !ok {
		return platform.Fail(404, "employee_not_found", "Сотрудник не найден.")
	}
	owner, err := s.repo.Owns(ctx, s.tenant, s.members.Issuer, target.Subject)
	if err != nil {
		return err
	}
	period, err := s.members.PeriodAccess(ctx, s.tenant, d.Employee, app.EmploymentFacts{Period: d.Period}, domain.AssignmentAccess{})
	if err != nil {
		return err
	}
	if owner || target.Subject == d.Actor || (!rights.Owner && (target.Role == domain.Admin || period.Role == domain.Admin)) {
		return platform.Fail(403, "dismiss_forbidden", "Нельзя уволить этого сотрудника.")
	}
	return nil
}

func (s employeeSession) reconcileDismissal(ctx context.Context, id uuid.UUID) error {
	return s.workspace.DB.Within(ctx, s.tenant, func(ctx context.Context) error {
		d, ready, err := s.repo.ReadDismissalCandidate(ctx, s.tenant, id)
		if err != nil || !ready {
			return err
		}
		if err = s.lockDismissal(ctx, d); err != nil {
			return err
		}
		// Re-read the exact period and confirmed transfer after acquiring the write locks.
		d, ready, err = s.repo.ReadyDismissal(ctx, s.tenant, id)
		if err != nil || !ready {
			return err
		}
		if err = s.authorizeDismissal(ctx, d); err != nil {
			var denied *platform.Error
			if errors.As(err, &denied) && denied.Status == 403 {
				return s.repo.ResolveDismissal(ctx, d, id, "awaiting_decision")
			}
			return err
		}
		if err = s.repo.CloseDismissedPeriod(ctx, d); err != nil {
			return err
		}
		if err = app.RevokeDismissedAccess(ctx, d, s.repo, &s.members); err != nil {
			return err
		}
		if err = s.members.ReleaseDismissalRestriction(ctx, s.tenant, d.Period, id); err != nil {
			return err
		}
		return s.repo.ResolveDismissal(ctx, d, id, "completed")
	})
}
