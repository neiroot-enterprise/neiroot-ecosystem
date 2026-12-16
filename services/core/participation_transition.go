package main

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"neiroot/internal/platform"
	"neiroot/internal/platform/storage"
	eco "neiroot/services/core/internal/modules/ecosystem/adapters/outbound"
	app "neiroot/services/core/internal/modules/ecosystem/application"
	settings "neiroot/services/core/internal/modules/settings/adapters/outbound"
)

func transitionParticipation(ctx context.Context, db *storage.DB, node string, args []string) error {
	if (len(args) != 3 && len(args) != 4) || (args[1] != "preview" && args[1] != "apply") {
		return errors.New("usage: participation-transition preview|apply ENTERPRISE_UUID [REVIEW_SHA256]")
	}
	id, err := uuid.Parse(args[2])
	if err != nil {
		return err
	}
	tenant := id.String()
	ctx, cancel := context.WithTimeout(ctx, 2*time.Minute)
	defer cancel()
	registry := eco.EmployeeWorkspaces{Registry: db, Node: node}
	ws, err := registry.Open(ctx, tenant)
	if err != nil {
		return err
	}
	defer ws.DB.Pool.Close()
	if ws.Archived {
		return errors.New("archived enterprise")
	}
	repo := eco.WorkspaceEmployees{Repository: eco.Repository{DB: ws.DB}}
	members := settings.WorkspaceRepository{Repository: settings.Repository{DB: ws.DB}, Issuer: platform.Env("OIDC_ISSUER")}
	transition := app.ParticipationTransition{Tx: ws.DB, Work: repo, Access: members, PublishedRole: registry.PublishedRole}
	if len(args) == 4 {
		transition.ReviewedDepartments = args[3]
	}
	apply := args[1] == "apply"
	summary, err := transition.Run(ctx, tenant, apply)
	if err != nil {
		return err
	}
	fmt.Printf("%s %+v\n", args[1], summary)
	if apply {
		if err = members.PublishPending(ctx, tenant, registry.PublishParticipation); err != nil {
			return fmt.Errorf("workspace committed, publication pending: %w", err)
		}
	}
	return nil
}
