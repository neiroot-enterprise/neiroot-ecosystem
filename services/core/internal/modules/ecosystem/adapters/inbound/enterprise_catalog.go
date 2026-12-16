package inbound

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"time"

	"github.com/go-chi/chi/v5"

	"neiroot/internal/platform"
	app "neiroot/services/core/internal/modules/ecosystem/application"
)

func EnterpriseCatalogRoutes(r chi.Router, service app.EnterpriseCatalogService, issuer string) {
	handler := func(execute func(context.Context, string, app.CatalogCommand) (any, error)) func(string, string) http.HandlerFunc {
		return catalogHandler(func(ctx context.Context, command app.CatalogCommand) (any, error) {
			ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
			defer cancel()
			return execute(ctx, issuer, command)
		}, writeEnterpriseCatalogError)
	}
	personal, workspace := handler(service.Personal), handler(service.Workspace)
	const enterprises = "/api/v2/enterprises"
	const enterprise = enterprises + "/{businessId:[0-9a-f-]{36}}"
	const departments = enterprise + "/departments"
	const department = departments + "/{departmentId:[0-9a-f-]{36}}"
	const organizations = "/api/v2/me/organizations"
	const organization = organizations + "/{organizationId:[0-9a-f-]{36}}"

	r.Get(enterprises, personal("businesses", "list"))
	r.Get(enterprise, workspace("businesses", "get"))
	r.Patch(enterprise, personal("businesses", "update"))
	r.Post(enterprise+"/archive", personal("businesses", "archive"))
	const positions = enterprise + "/positions"
	const position = positions + "/{positionId:[0-9a-f-]{36}}"
	r.Get(positions, workspace("positions", "list"))
	r.Get(position, workspace("positions", "get"))
	r.Post(positions, workspace("positions", "create"))
	r.Patch(position, workspace("positions", "update"))
	r.Post(position+"/archive", workspace("positions", "archive"))
	r.Post(position+"/restore", workspace("positions", "restore"))
	r.Get(departments, workspace("departments", "tree"))
	r.Post(departments, workspace("departments", "create"))
	r.Get(department, workspace("departments", "get"))
	r.Patch(department, workspace("departments", "update"))
	r.Post(department+"/restore", workspace("departments", "confirm-restore"))
	for _, action := range []string{"archive", "restore-preview", "move"} {
		r.Post(department+"/"+action, workspace("departments", action))
	}

	r.Get(organizations, personal("organizations", "list"))
	r.Post(organizations, personal("organizations", "create"))
	r.Get(organization, personal("organizations", "get"))
	r.Patch(organization, personal("organizations", "update"))
	r.Post(organization+"/archive", personal("organizations", "archive"))
	r.Post(organization+"/restore", personal("organizations", "restore"))

	r.Get(enterprise+"/organizations", personal("businesses", "organizations"))
	r.Put(enterprise+"/organizations/{organizationId:[0-9a-f-]{36}}", personal("businesses", "link"))
	r.Delete(enterprise+"/organizations/{organizationId:[0-9a-f-]{36}}", personal("businesses", "unlink"))
	r.Get(organization+"/enterprises", personal("organizations", "businesses"))
	r.Put(organization+"/enterprises/{businessId:[0-9a-f-]{36}}", personal("organizations", "link"))
	r.Delete(organization+"/enterprises/{businessId:[0-9a-f-]{36}}", personal("organizations", "unlink"))
}

func writeEnterpriseCatalogError(w http.ResponseWriter, r *http.Request, err error) {
	var response *platform.Error
	switch {
	case errors.Is(err, app.ErrWorkspaceNotFound):
		err = platform.Fail(http.StatusNotFound, "business_not_found", "Предприятие не найдено.")
	case errors.Is(err, app.ErrEnterpriseOnboardingRequired):
		err = platform.Fail(http.StatusForbidden, "onboarding_required", "Сначала задайте название личной экосистемы.")
	case errors.Is(err, app.ErrEnterpriseIdentityRequired):
		err = platform.Fail(http.StatusUnauthorized, "unauthenticated", "Войдите в аккаунт.")
	case !errors.As(err, &response):
		slog.Warn("enterprise catalog unavailable", "requestId", r.Header.Get("X-Request-ID"))
		err = platform.Fail(http.StatusServiceUnavailable, "catalog_unavailable", "Справочник временно недоступен. Попробуйте ещё раз.")
	}
	platform.WriteError(w, r, err)
}
