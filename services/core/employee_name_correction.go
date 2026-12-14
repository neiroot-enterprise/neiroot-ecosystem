package main

import (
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
	correction := app.PendingNameCorrection{Tx: s.workspace.DB, Repo: &s.repo, Access: s.settings, LockGrant: s.members.LockGrant, Authorize: s.settings.AuthorizeInvitationAccess}
	return correction.Execute(r.Context(), s.tenant, s.workspace.Name, s.employee, s.actor.Subject, r.Header.Get("Idempotency-Key"), input)
}
