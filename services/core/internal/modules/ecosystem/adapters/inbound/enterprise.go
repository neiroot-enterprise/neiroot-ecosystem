package inbound

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"time"

	"neiroot/internal/contracts"
	"neiroot/internal/platform"
	"neiroot/internal/platform/identity"
	app "neiroot/services/core/internal/modules/ecosystem/application"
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
			writeEnterpriseError(w, r, err)
			return
		}
		platform.JSON(w, http.StatusOK, contracts.CreatedEnterprise{Id: result.ID, Name: result.Name})
	}
}

func writeEnterpriseError(w http.ResponseWriter, r *http.Request, err error) {
	var invalidName *app.InvalidEnterpriseNameError
	switch {
	case errors.Is(err, app.ErrEnterpriseIdentityRequired):
		err = platform.Fail(http.StatusUnauthorized, "unauthenticated", "Войдите в аккаунт.")
	case errors.Is(err, app.ErrEnterpriseOnboardingRequired):
		err = platform.Fail(http.StatusForbidden, "onboarding_required", "Сначала задайте название личной экосистемы.")
	case errors.Is(err, app.ErrEnterpriseNameTaken):
		err = platform.Fail(409, "enterprise_name_taken", "В вашей экосистеме уже есть действующее предприятие с таким названием.")
	case errors.Is(err, app.ErrEnterpriseKeyConflict):
		err = platform.Fail(http.StatusConflict, "idempotency_conflict", "Название изменилось. Откройте форму заново и повторите сохранение.")
	case errors.As(err, &invalidName):
		err = platform.Fail(http.StatusUnprocessableEntity, "invalid_name", invalidName.Error())
	case errors.Is(err, app.ErrInvalidEnterpriseKey):
		err = platform.Fail(http.StatusUnprocessableEntity, "invalid_idempotency_key", "Укажите ключ операции длиной от 16 до 100 байт.")
	default:
		// Connection errors can contain a DSN. Only record the request correlation.
		slog.Warn("enterprise preparation unavailable", "requestId", r.Header.Get("X-Request-ID"))
		err = platform.Fail(http.StatusServiceUnavailable, "enterprise_unavailable", "Не удалось подготовить предприятие. Нажмите «Сохранить», чтобы повторить. Если ошибка повторяется, обратитесь к администратору.")
	}
	platform.WriteError(w, r, err)
}
