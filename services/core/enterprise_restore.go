package main

import (
	eco "neiroot/services/core/internal/modules/ecosystem/application"

	"neiroot/internal/contracts"
	"neiroot/internal/platform"
	"net/http"
)

func (h employeeWorkspaceHTTP) enterpriseRestore(confirm bool) employeeAction {
	return func(w http.ResponseWriter, r *http.Request, s employeeSession) (any, error) {
		var choice contracts.WorkEnterpriseRestore

		key := r.Header.Get("Idempotency-Key")
		if !confirm && r.ContentLength != 0 {
			var input contracts.RestoreCatalogInput
			if err := platform.Decode(w, r, &input); err != nil {
				return nil, err
			}
			choice.Name = input.Name
		}
		if confirm {
			if err := platform.Decode(w, r, &choice); err != nil {
				return nil, err
			}
			if !choice.Mode.Valid() || choice.Version < 1 {
				return nil, platform.Fail(422, "invalid_restore", "Выберите режим восстановления и подтвердите актуальную версию.")
			}
			if len(key) < 16 || len(key) > 100 {
				return nil, platform.Fail(400, "idempotency_required", "Необходим ключ повторной отправки.")
			}
		}
		service := eco.EnterpriseRestore{Tx: s.workspace.DB, Registry: h.workspaces.RestoreRegistry, Work: &s.repo, Roles: s.members}
		return service.Execute(r.Context(), s.tenant, h.issuer, s.actor.Subject, key, choice, confirm)
	}
}
