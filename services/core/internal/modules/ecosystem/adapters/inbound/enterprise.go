package inbound

import (
	"context"
	"errors"
	"log/slog"
	"neiroot/internal/contracts"
	"neiroot/internal/platform"
	"neiroot/internal/platform/identity"
	app "neiroot/services/core/internal/modules/ecosystem/application"
	"net/http"
	"time"
)

func CreateEnterprise(service app.EnterpriseService, issuer string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var input contracts.CatalogNameInput
		if err := platform.Decode(w, r, &input); err != nil {
			platform.WriteError(w, r, err)
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 60*time.Second)
		defer cancel()
		result, err := service.Create(ctx, issuer, identity.Current(ctx).Subject, r.Header.Get("Idempotency-Key"), input.Name)
		if err != nil {
			var expected *platform.Error
			if !errors.As(err, &expected) {
				// Connection errors can contain a DSN. Only record the request correlation.
				slog.Warn("enterprise preparation unavailable", "requestId", r.Header.Get("X-Request-ID"))
				err = platform.Fail(503, "enterprise_unavailable", "Повторите создание предприятия с тем же ключом.")
			}
			platform.WriteError(w, r, err)
			return
		}
		platform.JSON(w, http.StatusOK, contracts.CreatedEnterprise{Id: result.ID, Name: result.Name})
	}
}
