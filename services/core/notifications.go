package main

import (
	"context"
	"errors"
	"neiroot/internal/contracts"
	"neiroot/internal/platform"
	"neiroot/internal/platform/identity"
	app "neiroot/services/core/internal/modules/ecosystem/application"
	settings "neiroot/services/core/internal/modules/settings/application"
	"net/http"
	"slices"
	"strings"
)

func (s employeeSession) workNotifications(ctx context.Context) ([]contracts.WorkNotification, error) {
	subject := s.actor.Subject
	own, err := s.members.EmployeeForIdentity(ctx, s.tenant, s.members.Issuer, subject)
	if err != nil {
		return nil, err
	}
	reader := app.NotificationReader{Work: s.repo, Access: s.members, Tenant: s.tenant, Name: s.workspace.Name, Own: own}
	rights, err := (settings.WorkAccess{Membership: s.members, Participation: s.repo}).ForSubject(ctx, s.tenant, subject)
	var failure *platform.Error
	if err != nil && !(errors.As(err, &failure) && failure.Status == 403) {
		return nil, err
	}
	if err == nil && !s.workspace.Archived {
		reader.Hire = len(rights.Sources("hire", nil)) > 0
		reader.Dismiss = len(rights.Sources("dismiss", nil)) > 0
		if reader.Dismiss {
			issuer, owner, err := s.repo.OwnerIdentity(ctx, s.tenant)
			if err != nil {
				return nil, err
			}
			targets, err := s.members.NotificationTargets(ctx, s.tenant)
			if err != nil {
				return nil, err
			}
			reader.CanDismiss = func(period string) bool {
				target, ok := targets[period]
				return ok && target.Permitted(subject, rights.Owner, issuer == s.members.Issuer && target.Subject == owner)
			}
		}
	}
	return reader.Read(ctx)
}

func (h employeeWorkspaceHTTP) notifications(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	ctx := r.Context()
	var input contracts.ReadWorkNotifications
	if r.Method == http.MethodPost {
		if err := platform.Decode(w, r, &input); err != nil {
			platform.WriteError(w, r, err)
			return
		}
	}
	personal, err := h.personal.Get(ctx, h.issuer, identity.Current(ctx).Subject)
	if err != nil {
		platform.WriteError(w, r, err)
		return
	}
	former, err := h.workspaces.FormerNotificationSources(ctx, personal.ID)
	if err != nil {
		platform.WriteError(w, r, err)
		return
	}
	sources := map[string]bool{}
	for _, e := range personal.Enterprises {
		sources[e.ID] = true
	}
	for _, id := range former {
		sources[id] = true
	}
	out := contracts.WorkNotifications{Requests: []contracts.WorkNotification{}, History: []contracts.WorkNotification{}}
	var visible []string
	for id := range sources {
		if ctx.Err() != nil {
			return
		}
		s, e := h.session(ctx, id)
		if e != nil {
			out.Partial = true
			continue
		}
		var items []contracts.WorkNotification
		e = s.workspace.DB.Within(ctx, id, func(ctx context.Context) error {
			var err error
			items, err = s.workNotifications(ctx)
			return err
		})
		s.workspace.DB.Pool.Close()
		if e != nil {
			out.Partial = true
			continue
		}
		for _, item := range items {
			if item.Kind == contracts.Decision {
				out.Requests = append(out.Requests, item)
				continue
			}
			visible = append(visible, item.Id)
			out.History = append(out.History, item)
		}
	}
	read, err := h.workspaces.NotificationReads(ctx, personal.ID, visible, input.Ids)
	if err != nil {
		platform.WriteError(w, r, err)
		return
	}
	for i, item := range out.History {
		out.History[i].Unread = !read[item.Id]
	}
	newest := func(a, b contracts.WorkNotification) int {
		if c := b.OccurredAt.Compare(a.OccurredAt); c != 0 {
			return c
		}
		return strings.Compare(a.Id, b.Id)
	}
	slices.SortFunc(out.Requests, newest)
	slices.SortFunc(out.History, newest)
	platform.JSON(w, 200, out)
}
