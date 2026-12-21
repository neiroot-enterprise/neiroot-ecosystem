package main

import (
	"context"
	"errors"
	"net/http"
	"unicode/utf8"

	"github.com/google/uuid"
	"neiroot/internal/contracts"
	"neiroot/internal/platform"
	app "neiroot/services/core/internal/modules/ecosystem/application"
)

func checkPeriod(current, expected string) error {
	if current != expected {
		return platform.Fail(409, "period_changed", "Период работы сотрудника изменился. Обновите карточку.")
	}
	return nil
}

func transferCommand(tenant, employee, key string, in contracts.WorkTransfer) (app.Transfer, error) {
	var t app.Transfer
	if utf8.RuneCountInString(key) < 16 || utf8.RuneCountInString(key) > 100 || in.PeriodId == uuid.Nil || in.TargetEnterpriseId == uuid.Nil || in.TargetEnterpriseId.String() == tenant || !in.Kind.Valid() {
		return t, platform.Fail(422, "invalid_assignment_operation", "Проверьте действие, период, предприятие и ключ операции.")
	}
	rows, err := initialPlacements(in.Placements)
	if err != nil {
		return t, err
	}
	if in.TargetPeriodId != nil {
		if *in.TargetPeriodId == uuid.Nil || in.Kind != "add" || len(rows) == 0 {
			return t, platform.Fail(422, "invalid_target_period", "В действующем периоде можно только добавить назначения.")
		}
		t.ExpectedTargetPeriod = in.TargetPeriodId.String()
	}
	t.ID = uuid.NewSHA1(uuid.NameSpaceOID, []byte("employment:"+tenant+":"+key)).String()
	t.SourceEnterprise = tenant
	t.SourceEmployee = employee
	t.SourcePeriod = in.PeriodId.String()
	t.TargetEnterprise = in.TargetEnterpriseId.String()
	t.KeepSource = in.Kind == "add"
	t.Placements = rows
	return t, nil
}

func (h employeeWorkspaceHTTP) workTransfer(w http.ResponseWriter, r *http.Request, s employeeSession) (any, error) {
	var in contracts.WorkTransfer
	if err := platform.Decode(w, r, &in); err != nil {
		return nil, err
	}
	t, err := transferCommand(s.tenant, s.employee, r.Header.Get("Idempotency-Key"), in)
	if err != nil {
		return nil, err
	}
	ctx := r.Context()
	_, err = h.advanceAssignmentOperation(ctx, s, s.actor.Subject, t, nil)
	if err != nil {
		var failure *platform.Error
		if errors.As(err, &failure) && (failure.Status < 500 || failure.Code == "participation_pending") {
			return nil, err
		}
		// A transport failure may follow a commit. Only report an operation that
		// actually exists and is visible to the caller.
		op, readErr := h.transferView(ctx, s, t.ID)
		if readErr != nil || op.State == "stopped" {
			return nil, err
		}
		return op, nil
	}
	return h.transferView(ctx, s, t.ID)
}

// Called inside the same target transaction as the account link and receipt.
func (s employeeSession) applyTransferPlacements(ctx context.Context, employee string, t app.Transfer) (string, error) {
	period := t.ExpectedTargetPeriod
	if period == "" {
		var err error
		period, err = s.repo.StartEmployment(ctx, s.tenant, employee)
		if err != nil {
			return "", err
		}
		if err = s.members.StartUserPeriod(ctx, s.tenant, period, employee); err != nil {
			return "", err
		}
	}
	if err := s.addEmploymentPlacements(ctx, period, t.Placements); err != nil {
		return "", err
	}
	for _, p := range t.Placements {
		if p.Position == "" {
			if err := s.repo.Assign(ctx, s.tenant, employee, p.Department, true); err != nil {
				return "", err
			}
		}
	}
	return period, nil
}

func (h employeeWorkspaceHTTP) assignmentTargets(_ http.ResponseWriter, r *http.Request, s employeeSession) (any, error) {
	kind := contracts.WorkTransferKind(r.URL.Query().Get("kind"))
	if kind != "" && !kind.Valid() {
		return nil, platform.Fail(400, "invalid_operation_kind", "Выберите назначение или перевод.")
	}
	ctx, actor := r.Context(), s.actor.Subject
	var subject string
	var canEnd bool
	out := []contracts.WorkTransferTarget{}
	err := s.workspace.DB.Within(ctx, s.tenant, func(ctx context.Context) error {
		if _, err := s.employees.Get(ctx, actor, s.tenant, s.employee); err != nil {
			return err
		}
		period, err := s.repo.OpenPeriod(ctx, s.tenant, s.employee)
		if err != nil || period == "" {
			return err
		}
		grants, err := s.members.Grants(ctx, s.tenant, []string{s.employee})
		if err != nil {
			return err
		}
		g := grants[s.employee]
		if g.AccessRevoked || g.Subject == "" {
			return nil
		}
		subject = g.Subject
		err = s.authorizeDismissal(ctx, app.Dismissal{Tenant: s.tenant, Actor: actor, Employee: s.employee, Period: period})
		canEnd = err == nil
		if deniedTransfer(err) {
			return nil
		}
		return err
	})
	if err != nil || subject == "" || s.workspace.Archived || (kind == "transfer" && !canEnd) {
		return out, err
	}
	personal, err := h.personal.Get(ctx, h.issuer, actor)
	if err != nil {
		return nil, err
	}
	for _, e := range personal.Enterprises {
		if e.ID == s.tenant {
			continue
		}
		dst, err := h.session(ctx, e.ID)
		if err != nil {
			return nil, err
		}
		item := contracts.WorkTransferTarget{EnterpriseId: uuid.MustParse(e.ID), Name: e.Name, CanTransfer: canEnd}
		err = dst.workspace.DB.Within(ctx, e.ID, func(ctx context.Context) error {
			if _, err := dst.authorizeHire(ctx, actor, false); err != nil {
				return err
			}
			id, err := dst.members.EmployeeForIdentity(ctx, e.ID, dst.members.Issuer, subject)
			if err != nil || id == "" {
				return err
			}
			period, err := dst.repo.OpenPeriod(ctx, e.ID, id)
			if err != nil {
				return err
			}
			if period != "" {
				p := uuid.MustParse(period)
				item.TargetPeriodId = &p
				item.CanTransfer = false
				return nil
			}
			item.PreviouslyEmployed, err = dst.repo.HasEmploymentHistory(ctx, e.ID, id)
			return err
		})
		dst.workspace.DB.Pool.Close()
		if deniedTransfer(err) || dst.workspace.Archived {
			continue
		}
		if err != nil {
			return nil, err
		}
		if kind != "transfer" || item.CanTransfer {
			out = append(out, item)
		}
	}
	return out, nil
}

func deniedTransfer(err error) bool {
	var failure *platform.Error
	return errors.As(err, &failure) && (failure.Status == 403 || failure.Status == 404)
}
