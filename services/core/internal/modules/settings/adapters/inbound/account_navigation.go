package inbound

import (
	"errors"
	"net/http"

	"github.com/go-chi/chi/v5"
	"neiroot/internal/contracts"
	"neiroot/internal/platform"
	"neiroot/internal/platform/identity"
	"neiroot/services/core/internal/modules/settings/application"
)

func AccountNavigationRoutes(r chi.Router, service application.AccountNavigationService, issuer string) {
	r.Get("/api/v2/me/navigation", func(w http.ResponseWriter, r *http.Request) {
		ctx := r.Context()
		order, err := service.Read(ctx, issuer, identity.Current(ctx).Subject)
		if err != nil {
			platform.WriteError(w, r, accountNavigationError(err))
			return
		}
		platform.JSON(w, http.StatusOK, contracts.NavigationPreferences{Modules: order.Modules, Sections: order.Sections})
	})
	save := func(w http.ResponseWriter, r *http.Request) {
		var input contracts.NavigationOrder
		if err := platform.Decode(w, r, &input); err != nil {
			platform.WriteError(w, r, err)
			return
		}
		ctx := r.Context()
		items, err := service.Save(ctx, issuer, identity.Current(ctx).Subject, chi.URLParam(r, "moduleId"), input.Items)
		if err != nil {
			platform.WriteError(w, r, accountNavigationError(err))
			return
		}
		platform.JSON(w, http.StatusOK, contracts.NavigationOrder{Items: items})
	}
	r.Put("/api/v2/me/navigation/modules", save)
	r.Put("/api/v2/me/navigation/modules/{moduleId}/sections", save)
}

func accountNavigationError(err error) error {
	switch {
	case errors.Is(err, application.ErrNavigationOnboardingRequired):
		return platform.Fail(http.StatusForbidden, "onboarding_required", "Сначала укажите название личной экосистемы.")
	case errors.Is(err, application.ErrUnknownNavigationModule):
		return platform.Fail(http.StatusUnprocessableEntity, "invalid_navigation_module", "Неизвестный модуль меню.")
	case errors.Is(err, application.ErrInvalidNavigationOrder):
		return platform.Fail(http.StatusUnprocessableEntity, "invalid_navigation_order", "Порядок меню содержит неизвестные или повторяющиеся пункты либо пустой список.")
	default:
		return platform.Fail(http.StatusServiceUnavailable, "navigation_unavailable", "Личный порядок меню временно недоступен. Попробуйте ещё раз.")
	}
}
