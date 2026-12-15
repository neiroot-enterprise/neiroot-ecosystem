package main

import (
	"neiroot/internal/contracts"
	"neiroot/internal/platform"
	"neiroot/internal/platform/identity"
	"net/http"
)

func (h employeeWorkspaceHTTP) profile(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	ctx := r.Context()
	actor := identity.Current(ctx)
	completed, err := h.personal.Completed(ctx, h.issuer, actor.Subject)
	if err != nil {
		platform.WriteError(w, r, err)
		return
	}
	if !completed {
		platform.WriteError(w, r, platform.Fail(403, "onboarding_required", "Сначала назовите личную экосистему."))
		return
	}
	profiles, err := h.workspaces.Profiles(ctx, h.issuer, []string{actor.Subject})
	if err != nil {
		platform.WriteError(w, r, err)
		return
	}
	p := profiles[actor.Subject]
	p.Initialize(actor)
	if r.Method == http.MethodPatch {
		var input contracts.WorkProfileChange
		if err := platform.Decode(w, r, &input); err != nil {
			platform.WriteError(w, r, err)
			return
		}
		if err := p.Change(input); err != nil {
			platform.WriteError(w, r, err)
			return
		}
		if err := h.workspaces.SaveProfile(ctx, h.issuer, actor.Subject, p); err != nil {
			platform.WriteError(w, r, err)
			return
		}
	}
	platform.JSON(w, 200, p.Profile)
}
