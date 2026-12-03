package inbound

import (
	"errors"
	"net/http"

	"github.com/go-chi/chi/v5"

	"neiroot/internal/contracts"
	"neiroot/internal/platform"
	"neiroot/internal/platform/identity"
	app "neiroot/services/core/internal/modules/ecosystem/application"
)

func PersonalEcosystemRoutes(r chi.Router, service app.PersonalEcosystemService, issuer string) {
	r.Get("/api/v2/me/ecosystem", func(w http.ResponseWriter, r *http.Request) {
		ctx := r.Context()
		result, err := service.Get(ctx, issuer, identity.Current(ctx).Subject)
		if err != nil {
			platform.WriteError(w, r, platform.Fail(http.StatusServiceUnavailable, "ecosystem_unavailable", "Личная экосистема временно недоступна. Попробуйте ещё раз."))
			return
		}
		enterprises := make([]contracts.PersonalEnterprise, 0, len(result.Enterprises))
		for _, enterprise := range result.Enterprises {
			enterprises = append(enterprises, contracts.PersonalEnterprise{
				Id: enterprise.ID, Name: enterprise.Name, Role: contracts.Role(enterprise.Role),
			})
		}
		platform.JSON(w, http.StatusOK, contracts.PersonalEcosystem{
			Id: result.ID, Name: result.Name, Enterprises: enterprises,
		})
	})
	r.Get("/api/v2/me/ecosystem/name", func(w http.ResponseWriter, r *http.Request) {
		ctx := r.Context()
		name, err := service.GetName(ctx, issuer, identity.Current(ctx).Subject)
		if err != nil {
			platform.WriteError(w, r, platform.Fail(http.StatusServiceUnavailable, "ecosystem_unavailable", "Личная экосистема временно недоступна. Попробуйте ещё раз."))
			return
		}
		platform.JSON(w, http.StatusOK, contracts.PersonalEcosystemNameResult{Name: name})
	})
	r.Put("/api/v2/me/ecosystem/name", func(w http.ResponseWriter, r *http.Request) {
		var input contracts.PersonalEcosystemName
		if err := platform.Decode(w, r, &input); err != nil {
			platform.WriteError(w, r, err)
			return
		}
		ctx := r.Context()
		err := service.SetName(ctx, issuer, identity.Current(ctx).Subject, input.Name)
		if errors.Is(err, app.ErrInvalidPersonalEcosystemName) {
			platform.WriteError(w, r, platform.Fail(http.StatusUnprocessableEntity, "invalid_name", "Укажите название экосистемы длиной от 1 до 120 символов."))
			return
		}
		if err != nil {
			platform.WriteError(w, r, platform.Fail(http.StatusServiceUnavailable, "ecosystem_unavailable", "Не удалось сохранить название. Попробуйте ещё раз."))
			return
		}
		w.WriteHeader(http.StatusNoContent)
	})
}
