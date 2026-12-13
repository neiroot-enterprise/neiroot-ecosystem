package main

import (
	"context"
	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"neiroot/internal/contracts"
	"neiroot/internal/platform"
	pg "neiroot/services/core/internal/modules/ecosystem/adapters/outbound"
	app "neiroot/services/core/internal/modules/ecosystem/application"
	settings "neiroot/services/core/internal/modules/settings/application"
	"net/http"
	"unicode/utf8"
)

func (h employeeWorkspaceHTTP) continueTransfer(w http.ResponseWriter, r *http.Request, s employeeSession) (any, error) {
	var input contracts.WorkDecision
	if err := platform.Decode(w, r, &input); err != nil {
		return nil, err
	}
	id, err := uuid.Parse(chi.URLParam(r, "operationId"))
	if err != nil || id == uuid.Nil {
		return nil, platform.Fail(404, "operation_not_found", "Перевод не найден.")
	}
	command := app.ContinueTransfer{Executor: s.actor.Subject, Key: r.Header.Get("Idempotency-Key"), Version: input.Version}
	if command.Version < 1 || utf8.RuneCountInString(command.Key) < 16 || utf8.RuneCountInString(command.Key) > 100 {
		return nil, platform.Fail(422, "invalid_continue", "Укажите версию операции и ключ команды.")
	}
	var source pg.AssignmentOperation
	var replay bool
	err = s.workspace.DB.Within(r.Context(), s.tenant, func(ctx context.Context) error {
		rights, err := (settings.WorkAccess{Membership: s.members, Participation: s.repo}).ForSubject(ctx, s.tenant, command.Executor)
		if err != nil {
			return err
		}
		if len(rights.Sources("dismiss", nil)) == 0 {
			return platform.Fail(403, "transfer_forbidden", "Нет права завершать работу сотрудника.")
		}
		var found bool
		source, found, err = s.repo.AssignmentOperation(ctx, s.tenant, id.String())
		if err != nil {
			return err
		}
		if !found || source.Transfer.KeepSource || source.Transfer.SourceEnterprise != s.tenant || source.Employee != "" {
			return platform.Fail(404, "operation_not_found", "Перевод не найден.")
		}
		replay, err = s.checkContinue(ctx, command, source.Transfer)
		return err
	})
	if err != nil {
		return nil, err
	}
	if !replay {
		target, err := h.session(r.Context(), source.Transfer.TargetEnterprise)
		if err != nil {
			return nil, err
		}
		defer target.workspace.DB.Pool.Close()
		spaces := assignmentWorkspaces{source: s, target: target}
		if err = spaces.completeSource(r.Context(), source.Actor, source.Transfer, &command); err != nil {
			return nil, err
		}
	}
	return contracts.WorkOperation{Kind: contracts.WorkOperationKindTransfer, OperationId: id, State: contracts.WorkOperationStateCompleted, Version: command.Version + 1, AllowedActions: []string{}}, nil
}

func (s employeeSession) checkContinue(ctx context.Context, c app.ContinueTransfer, t app.Transfer) (bool, error) {
	if err := s.settings.CheckMutation(); err != nil {
		return false, err
	}
	d := app.Dismissal{Tenant: s.tenant, Employee: t.SourceEmployee, Actor: c.Executor}
	if err := s.lockDismissal(ctx, d); err != nil {
		return false, err
	}
	period, version, state, err := s.repo.TransferHistory(ctx, s.tenant, t)
	if err != nil {
		return false, err
	}
	d.Period = period
	if err = s.authorizeDismissal(ctx, d); err != nil {
		return false, err
	}
	replay, err := s.repo.HasContinueCommand(ctx, s.tenant, t.ID, c)
	if err != nil || replay {
		return replay, err
	}
	if state != "pending" || version != c.Version {
		return false, platform.Fail(409, "operation_changed", "Состояние перевода изменилось.")
	}
	return false, nil
}
