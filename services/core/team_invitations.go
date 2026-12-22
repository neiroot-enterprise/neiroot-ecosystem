package main

import (
	"context"
	"log/slog"
	"net/http"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"neiroot/internal/contracts"
	"neiroot/internal/platform"
	"neiroot/internal/platform/identity"
)

// Repair routing hints on the existing reconciliation pass, including after
// a crash between account creation and the registry update.
func (h employeeWorkspaceHTTP) syncInvitationRoutes(ctx context.Context, s employeeSession) {
	subjects, err := s.members.InvitationSubjects(ctx, s.tenant)
	if err == nil {
		err = h.workspaces.SyncInvitationRoutes(ctx, s.tenant, h.issuer, subjects)
	}
	if err != nil && ctx.Err() == nil {
		slog.Warn("invitation routing postponed", "enterpriseId", s.tenant)
	}
}

func (h employeeWorkspaceHTTP) teamInvitations(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	ctx := r.Context()
	actor := identity.Current(ctx)
	ready, err := h.personal.Completed(ctx, h.issuer, actor.Subject)
	if err != nil {
		platform.WriteError(w, r, err)
		return
	}
	if !ready {
		platform.WriteError(w, r, platform.Fail(403, "onboarding_required", "Сначала назовите личную экосистему."))
		return
	}
	ids, err := h.workspaces.InvitationWorkspaces(ctx, h.issuer, actor.Subject)
	if err != nil {
		platform.WriteError(w, r, err)
		return
	}
	result := []contracts.PendingTeamInvitation{}
	for _, id := range ids {
		s, err := h.session(ctx, id)
		if err != nil {
			platform.WriteError(w, r, err)
			return
		}
		if s.workspace.Archived {
			s.workspace.DB.Pool.Close()
			continue
		}
		items, err := s.settings.PendingInvitations(ctx, actor, id)
		s.workspace.DB.Pool.Close()
		if err != nil {
			platform.WriteError(w, r, err)
			return
		}
		for _, item := range items {
			result = append(result, contracts.PendingTeamInvitation{Id: item.ID, EnterpriseId: id, EnterpriseName: s.workspace.Name, ExpiresAt: item.ExpiresAt})
		}
	}
	platform.JSON(w, 200, result)
}

func (h employeeWorkspaceHTTP) teamDecision(accept bool) employeeAction {
	return func(_ http.ResponseWriter, r *http.Request, s employeeSession) (any, error) {
		item, err := s.settings.DecideInvitation(r.Context(), s.actor, s.tenant, chi.URLParam(r, "invitationId"), accept)
		if err != nil || !accept {
			return nil, err
		}
		h.linkAssignmentsAfterAcceptance(r.Context(), s)
		return contracts.PersonalEnterprise{Id: item.ID, Name: item.Name, Role: contracts.Role(item.Role)}, nil
	}
}

func (h employeeWorkspaceHTTP) invitationDecline(w http.ResponseWriter, r *http.Request, s employeeSession) (any, error) {
	w.Header().Set("Cache-Control", "no-store")
	id := chi.URLParam(r, "invitationId")
	if _, err := uuid.Parse(id); err != nil || s.workspace.Archived {
		return nil, platform.Fail(404, "event_unavailable", "Это уведомление недоступно.")
	}
	event, err := s.settings.InvitationDecline(r.Context(), s.actor, s.tenant, id)
	if err != nil {
		return nil, err
	}
	return contracts.InvitationDeclineEvent{Id: id, EnterpriseId: s.tenant, EmployeeId: event.EmployeeID, OccurredAt: event.OccurredAt, Type: contracts.InvitationDeclined}, nil
}
