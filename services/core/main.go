package main

import (
	"context"
	"embed"
	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"neiroot/internal/platform"
	"neiroot/internal/platform/identity"
	"neiroot/internal/platform/storage"
	ecosystemHTTP "neiroot/services/core/internal/modules/ecosystem/adapters/inbound"
	ecosystemPG "neiroot/services/core/internal/modules/ecosystem/adapters/outbound"
	ecosystemApp "neiroot/services/core/internal/modules/ecosystem/application"
	settingsHTTP "neiroot/services/core/internal/modules/settings/adapters/inbound"
	settingsPG "neiroot/services/core/internal/modules/settings/adapters/outbound"
	settingsApp "neiroot/services/core/internal/modules/settings/application"
	"net/http"
	"os/signal"
	"syscall"
	"time"
)

//go:embed migrations/*.sql
var migrations embed.FS

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	node := platform.EnvDefault("ENTERPRISE_NODE_ID", "local")
	workspaces := ecosystemPG.EnterpriseDatabases{AdminURL: platform.EnvDefault("ENTERPRISE_PROVISION_URL", ""), Node: node}
	if platform.EnvDefault("MIGRATE_ONLY", "") == "true" {
		migrationURL := platform.Env("MIGRATION_DATABASE_URL")
		if err := storage.Migrate(migrationURL, migrations); err != nil {
			panic(err)
		}
		registry, err := pgx.Connect(ctx, migrationURL)
		if err != nil {
			panic(err)
		}
		defer registry.Close(context.Background())
		if err := workspaces.UpgradePublishedWorkspaces(ctx, registry); err != nil {
			panic(err)
		}
		return
	}
	db, err := storage.Open(ctx, platform.Env("DATABASE_URL"))
	if err != nil {
		panic(err)
	}
	defer db.Pool.Close()
	invitationCipher, err := settingsPG.NewInvitationCipher(platform.Env("INVITATION_ENCRYPTION_KEY"))
	if err != nil {
		panic(err)
	}
	settings := &settingsApp.Service{Repo: &settingsPG.Repository{DB: db, InvitationCipher: invitationCipher}, Tx: db, PublicURL: platform.Env("PUBLIC_URL")}
	ecosystem := &ecosystemApp.Service{Repo: &ecosystemPG.Repository{DB: db}, Access: settings, Tx: db, PublicURL: platform.Env("PUBLIC_URL"), Identity: &settingsPG.Keycloak{BaseURL: platform.Env("KEYCLOAK_INTERNAL_URL"), Realm: "neiroot", ClientID: "neiroot-provisioner", Secret: platform.Env("KEYCLOAK_PROVISIONER_SECRET"), HTTP: &http.Client{Timeout: 15 * time.Second}}}
	settings.Employees = ecosystem
	r := chi.NewRouter()
	r.Get("/health", func(w http.ResponseWriter, r *http.Request) { platform.JSON(w, 200, map[string]bool{"ok": true}) })
	r.Get("/ready", func(w http.ResponseWriter, r *http.Request) {
		if db.Pool.Ping(r.Context()) != nil {
			w.WriteHeader(503)
			return
		}
		w.WriteHeader(204)
	})
	r.Get("/metrics", platform.Metrics)
	sh := settingsHTTP.HTTP{Service: settings, Navigation: &settingsApp.NavigationService{Repo: &settingsPG.NavigationRepository{DB: db}, Tx: db, Access: settings}}
	ch := ecosystemHTTP.HTTP{Service: ecosystem, Catalog: &ecosystemApp.CatalogService{Repo: &ecosystemPG.Repository{DB: db}, Tx: db, Access: settings}}
	enterprises := ecosystemApp.EnterpriseService{
		Registry:   ecosystemPG.EnterpriseRegistry{Pool: db.Pool, Node: node},
		Workspaces: workspaces,
	}
	personalEcosystems := ecosystemApp.PersonalEcosystemService{
		Store: ecosystemPG.PersonalEcosystems{Pool: db.Pool},
	}
	accountNavigation := settingsApp.AccountNavigationService{
		Repo:       settingsPG.AccountNavigationRepository{Pool: db.Pool},
		Onboarding: personalEcosystems,
	}
	issuer := platform.Env("OIDC_ISSUER")
	employeeWorkspaces := employeeWorkspaceHTTP{
		workspaces: ecosystemPG.EmployeeWorkspaces{Registry: db, Node: node},
		personal:   personalEcosystems, identity: ecosystem.Identity, cipher: invitationCipher, issuer: issuer,
		publicURL: ecosystem.PublicURL,
	}
	go employeeWorkspaces.runParticipationPublisher(ctx)
	employeeWorkspaces.public(r)
	sh.Public(r)
	r.Group(func(r chi.Router) {
		r.Use(identity.Auth(issuer, platform.Env("OIDC_INTERNAL_ISSUER"), "core-api"))
		sh.Protected(r)
		employeeWorkspaces.protected(r)
		ecosystemHTTP.PersonalEcosystemRoutes(r, personalEcosystems, issuer)
		ecosystemHTTP.EnterpriseCatalogRoutes(r, ecosystemApp.EnterpriseCatalogService{Catalogs: &ecosystemPG.EnterpriseCatalogs{Registry: db, Node: node}}, issuer)
		settingsHTTP.AccountNavigationRoutes(r, accountNavigation, issuer)
		r.Post("/api/v2/enterprises", ecosystemHTTP.CreateEnterprise(enterprises, issuer))
		r.Route("/api/v1/tenants/{tenantId:[0-9a-f-]{36}}", func(r chi.Router) { ch.Routes(r); sh.Tenant(r) })
	})
	platform.Run(ctx, platform.EnvDefault("LISTEN_ADDR", ":8080"), r)
}
