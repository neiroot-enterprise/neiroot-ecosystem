package main

import (
	"context"
	"net/http"

	"github.com/google/uuid"
	"neiroot/internal/contracts"
	"neiroot/internal/platform"
	app "neiroot/services/core/internal/modules/ecosystem/application"
	settings "neiroot/services/core/internal/modules/settings/application"
)

func (h employeeWorkspaceHTTP) changeWorkAccess(w http.ResponseWriter, r *http.Request, s employeeSession) (any, error) {
	var input contracts.WorkAccessChange
	if err := platform.Decode(w, r, &input); err != nil {
		return nil, err
	}
	if input.PeriodId == uuid.Nil || input.Version < 1 || !input.Action.Valid() {
		return nil, platform.Fail(422, "invalid_work_access", "Проверьте период работы и действие.")
	}
	if err := s.settings.CheckMutation(); err != nil {
		return nil, err
	}
	var result contracts.WorkAccessState
	err := s.workspace.DB.Within(r.Context(), s.tenant, func(ctx context.Context) error {
		if err := s.lockDismissal(ctx, app.Dismissal{Employee: s.employee}); err != nil {
			return err
		}
		command := settings.ManualAccessChange{
			Tenant: s.tenant, Actor: s.actor.Subject, Issuer: s.members.Issuer, Employee: s.employee,
			Period: input.PeriodId.String(), Version: input.Version, Action: string(input.Action),
		}
		var err error
		result.Suspended, err = command.Apply(ctx, s.members, s.repo)
		return err
	})
	return result, err
}
