package main

import (
	"context"
	"errors"
	"os"
	"slices"
	"sync"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/stdlib"
	"github.com/pressly/goose/v3"
	"neiroot/internal/platform"
	"neiroot/internal/platform/storage"
	pg "neiroot/services/core/internal/modules/ecosystem/adapters/outbound"
	app "neiroot/services/core/internal/modules/ecosystem/application"
	"neiroot/services/core/internal/modules/ecosystem/domain"
)

type interruptedPreparation struct{ delegate app.WorkspaceProvisioner }

func (p interruptedPreparation) Prepare(ctx context.Context, r app.EnterpriseReservation, issuer, subject string) (int64, error) {
	_, err := p.delegate.Prepare(ctx, r, issuer, subject)
	if err != nil {
		return 0, err
	}
	return 0, errors.New("test interruption before registry publication")
}

// Run with a disposable PostgreSQL cluster. Its lifecycle owns all generated databases.
func TestEnterpriseRealPostgres(t *testing.T) {
	const currentWorkspaceSchema = 11
	migrationURL := os.Getenv("ENTERPRISE_TEST_MIGRATION_URL")
	if migrationURL == "" {
		t.Skip("requires isolated PostgreSQL cluster")
	}
	ctx := context.Background()
	if err := storage.Migrate(migrationURL, migrations); err != nil {
		t.Fatal(err)
	}
	db, err := storage.Open(ctx, os.Getenv("ENTERPRISE_TEST_REGISTRY_URL"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Pool.Close()
	provisionURL := os.Getenv("ENTERPRISE_TEST_PROVISION_URL")
	provision := pg.EnterpriseDatabases{AdminURL: provisionURL, Node: "test"}
	registry := pg.EnterpriseRegistry{Pool: db.Pool, Node: "test"}
	service := app.EnterpriseService{Registry: registry, Workspaces: provision}
	issuer, subject := "test-issuer", platform.UUID()
	keyA, keyB := platform.UUID(), platform.UUID()
	create := func(key, name string) (app.Enterprise, error) { return service.Create(ctx, issuer, subject, key, name) }
	checkError := func(err, expected error) {
		t.Helper()
		if !errors.Is(err, expected) {
			t.Fatalf("expected %v, got %v", expected, err)
		}
	}
	_, err = create(keyA, "Предприятие № 105 / 2026 & Co.")
	checkError(err, app.ErrEnterpriseOnboardingRequired)
	var ecosystem string
	err = db.Pool.QueryRow(ctx, "INSERT INTO ecosystem.personal_ecosystems(issuer,subject) VALUES($1,$2) RETURNING id", issuer, subject).Scan(&ecosystem)
	if err != nil {
		t.Fatal(err)
	}
	_, err = create(keyA, "Предприятие № 105 / 2026 & Co.")
	checkError(err, app.ErrEnterpriseOnboardingRequired)
	if _, err = db.Pool.Exec(ctx, "UPDATE ecosystem.personal_ecosystems SET name='Test' WHERE id=$1", ecosystem); err != nil {
		t.Fatal(err)
	}
	_, err = service.Create(ctx, "other-issuer", subject, keyA, "Предприятие № 105 / 2026 & Co.")
	checkError(err, app.ErrEnterpriseOnboardingRequired)
	// Simulate an unavailable provisioning connection after durable reservation.
	broken := service
	broken.Workspaces = pg.EnterpriseDatabases{Node: "test"}
	if _, err = broken.Create(ctx, issuer, subject, keyA, "Предприятие № 105 / 2026 & Co."); err == nil {
		t.Fatal("expected preparation failure")
	}
	var reservedID, databaseA string
	err = db.Pool.QueryRow(ctx, "SELECT id,database_name FROM ecosystem.enterprise_registry WHERE ecosystem_id=$1 AND request_key=$2 AND schema_version IS NULL", ecosystem, keyA).Scan(&reservedID, &databaseA)
	if err != nil {
		t.Fatal(err)
	}
	broken.Workspaces = interruptedPreparation{provision}
	if _, err = broken.Create(ctx, issuer, subject, keyA, "Предприятие № 105 / 2026 & Co."); err == nil {
		t.Fatal("expected publication interruption")
	}
	var count int
	err = db.Pool.QueryRow(ctx, "SELECT count(*) FROM ecosystem.owned_enterprises WHERE ecosystem_id=$1", ecosystem).Scan(&count)
	if err != nil || count != 0 {
		t.Fatalf("premature publication: %d %v", count, err)
	}
	a, err := create(keyA, "Предприятие № 105 / 2026 & Co.")
	if err != nil || a.ID != reservedID {
		t.Fatalf("resume: %v %v", a, err)
	}
	again, err := create(keyA, "Предприятие № 105 / 2026 & Co.")
	if err != nil || again != a {
		t.Fatalf("lost response retry: %v %v", again, err)
	}
	_, err = create(keyA, "Changed")
	checkError(err, app.ErrEnterpriseKeyConflict)
	const callers = 6
	var group sync.WaitGroup
	var results [callers]app.Enterprise
	var errs [callers]error
	for i := range callers {
		group.Go(func() { results[i], errs[i] = create(keyB, "105 № + &") })
	}
	group.Wait()
	for i, b := range results {
		if errs[i] != nil || b != results[0] || b.ID == a.ID {
			t.Fatalf("parallel request %d: %v %v", i, b, errs[i])
		}
	}
	for _, enterprise := range []app.Enterprise{a, results[0]} {
		var database string
		var version int64
		err = db.Pool.QueryRow(ctx, "SELECT database_name,schema_version FROM ecosystem.enterprise_registry WHERE id=$1 AND node_id='test'", enterprise.ID).Scan(&database, &version)
		if err != nil || version != currentWorkspaceSchema || (database == databaseA) != (enterprise.ID == a.ID) {
			t.Fatalf("placement: %s %d %v", database, version, err)
		}
		cfg := db.Pool.Config().ConnConfig.Copy()
		cfg.Database = database
		workspace, err := pgx.ConnectConfig(ctx, cfg)
		if err != nil {
			t.Fatal(err)
		}
		var localID, localIssuer, localSubject string
		err = pgx.BeginFunc(ctx, workspace, func(tx pgx.Tx) error {
			if _, err := tx.Exec(ctx, "SELECT set_config('app.tenant_id',$1,true)", enterprise.ID); err != nil {
				return err
			}
			return tx.QueryRow(ctx, `SELECT enterprise_id,issuer,subject,(SELECT count(*) FROM ecosystem.employees)
				FROM ecosystem.ownership`).Scan(&localID, &localIssuer, &localSubject, &count)
		})
		workspace.Close(ctx)
		if err != nil || localID != enterprise.ID || localIssuer != issuer || localSubject != subject || count != 0 {
			t.Fatalf("workspace: %s %s %s %d %v", localID, localIssuer, localSubject, count, err)
		}
	}
	err = db.Pool.QueryRow(ctx, "SELECT count(*) FROM ecosystem.owned_enterprises WHERE ecosystem_id=$1 AND role='owner'", ecosystem).Scan(&count)
	if err != nil || count != 2 {
		t.Fatalf("published ownerships: %d %v", count, err)
	}
	personal := app.PersonalEcosystemService{Store: pg.PersonalEcosystems{Pool: db.Pool}}
	before, err := personal.Get(ctx, issuer, subject)
	if err != nil || len(before.Enterprises) != 2 {
		t.Fatalf("personal structure before rename: %+v %v", before, err)
	}
	if err = personal.SetName(ctx, issuer, subject, "Renamed"); err != nil {
		t.Fatal(err)
	}
	after, err := personal.Get(ctx, issuer, subject)
	if err != nil || after.ID != ecosystem || after.Name == nil || *after.Name != "Renamed" || !slices.Equal(after.Enterprises, before.Enterprises) {
		t.Fatalf("rename changed the personal structure: before=%+v after=%+v error=%v", before, after, err)
	}
	// Restore A's original schema using Goose. B stays on the current version.
	ownerConfig, err := pgx.ParseConfig(provision.AdminURL)
	if err != nil {
		t.Fatal(err)
	}
	ownerConfig.Database = databaseA
	workspace := stdlib.OpenDB(*ownerConfig)
	defer workspace.Close()
	provider, err := goose.NewProvider(goose.DialectPostgres, workspace,
		os.DirFS("internal/modules/ecosystem/adapters/outbound/enterprise_migrations"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := provider.DownTo(ctx, 1); err != nil {
		t.Fatal(err)
	}
	legacyEmployeeID := platform.UUID()
	if _, err := workspace.ExecContext(ctx, "INSERT INTO company.employees(id) VALUES ($1)", legacyEmployeeID); err != nil {
		t.Fatal(err)
	}
	ownerRegistry, err := pgx.Connect(ctx, migrationURL)
	if err != nil {
		t.Fatal(err)
	}
	defer ownerRegistry.Close(ctx)
	for range 2 {
		// The second run simulates a workspace commit followed by a lost registry update.
		if _, err := ownerRegistry.Exec(ctx, "UPDATE ecosystem.enterprise_registry SET schema_version=1 WHERE id=$1", a.ID); err != nil {
			t.Fatal(err)
		}
		if err := provision.UpgradePublishedWorkspaces(ctx, ownerRegistry); err != nil {
			t.Fatal(err)
		}
		var upgradedVersion int64
		if err := ownerRegistry.QueryRow(ctx, "SELECT schema_version FROM ecosystem.enterprise_registry WHERE id=$1", a.ID).Scan(&upgradedVersion); err != nil || upgradedVersion != currentWorkspaceSchema {
			t.Fatalf("upgraded registry version: %d %v", upgradedVersion, err)
		}
		var localID string
		if err := workspace.QueryRowContext(ctx, "SELECT enterprise_id FROM ecosystem.ownership").Scan(&localID); err != nil || localID != a.ID {
			t.Fatalf("upgraded workspace owner: %s %v", localID, err)
		}
	}
	workspaceConfig := db.Pool.Config().ConnConfig.Copy()
	workspaceConfig.Database = databaseA
	runtimeDB := stdlib.OpenDB(*workspaceConfig)
	defer runtimeDB.Close()
	runtime, err := runtimeDB.Conn(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer runtime.Close()
	if err := runtime.QueryRowContext(ctx, "SELECT count(*) FROM ecosystem.employees").Scan(&count); err != nil || count != 0 {
		t.Fatalf("employee visible without tenant context: %d %v", count, err)
	}
	tx, err := runtime.BeginTx(ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(ctx, "SELECT set_config('app.tenant_id',$1,true)", a.ID); err != nil {
		t.Fatal(err)
	}
	var persistedEmployeeID, persistedTenantID string
	var hasPersonalData bool
	err = tx.QueryRowContext(ctx, `SELECT id, tenant_id, full_name IS NOT NULL OR access_state IS NOT NULL
		FROM ecosystem.employees`).Scan(&persistedEmployeeID, &persistedTenantID, &hasPersonalData)
	if err != nil || persistedEmployeeID != legacyEmployeeID || persistedTenantID != a.ID || hasPersonalData {
		t.Fatalf("upgraded employee: id=%s tenant=%s personal_data=%t err=%v", persistedEmployeeID, persistedTenantID, hasPersonalData, err)
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}

	t.Run("v3 departments survive upgrade", func(t *testing.T) {
		b := results[0]
		var databaseB string
		if err := ownerRegistry.QueryRow(ctx, "SELECT database_name FROM ecosystem.enterprise_registry WHERE id=$1", b.ID).Scan(&databaseB); err != nil {
			t.Fatal(err)
		}
		config := ownerConfig.Copy()
		config.Database = databaseB
		previousWorkspace := stdlib.OpenDB(*config)
		defer previousWorkspace.Close()
		previousProvider, err := goose.NewProvider(goose.DialectPostgres, previousWorkspace,
			os.DirFS("internal/modules/ecosystem/adapters/outbound/enterprise_migrations"))
		if err != nil {
			t.Fatal(err)
		}
		if _, err := previousProvider.DownTo(ctx, 3); err != nil {
			t.Fatal(err)
		}
		departmentID := platform.UUID()
		conn, err := pgx.ConnectConfig(ctx, config)
		if err != nil {
			t.Fatal(err)
		}
		defer conn.Close(ctx)
		withWorkspace := func(use func(pgx.Tx) error) error {
			return pgx.BeginFunc(ctx, conn, func(tx pgx.Tx) error {
				if _, err := tx.Exec(ctx, "SELECT set_config('app.tenant_id',$1,true)", b.ID); err != nil {
					return err
				}
				return use(tx)
			})
		}
		if err := withWorkspace(func(tx pgx.Tx) error {
			_, err := tx.Exec(ctx, `INSERT INTO ecosystem.departments (id, tenant_id, business_id, name, position, created_at)
				VALUES ($1,$2,$2,'Existing department',2,now())`, departmentID, b.ID)
			return err
		}); err != nil {
			t.Fatal(err)
		}
		if _, err := ownerRegistry.Exec(ctx, "UPDATE ecosystem.enterprise_registry SET schema_version=3 WHERE id=$1", b.ID); err != nil {
			t.Fatal(err)
		}
		if err := provision.UpgradePublishedWorkspaces(ctx, ownerRegistry); err != nil {
			t.Fatal(err)
		}
		if err := withWorkspace(func(tx pgx.Tx) error {
			var name string
			var position int
			if err := tx.QueryRow(ctx, "SELECT name,position FROM ecosystem.departments WHERE id=$1", departmentID).Scan(&name, &position); err != nil {
				return err
			}
			if name != "Existing department" || position != 2 {
				t.Errorf("existing department changed: name=%q position=%d", name, position)
			}
			return nil
		}); err != nil {
			t.Fatalf("existing department lost during upgrade: %v", err)
		}
	})

	t.Run("open known workspace while registry is down", func(t *testing.T) {
		catalog := app.EnterpriseCatalogService{Catalogs: &pg.EnterpriseCatalogs{Registry: db, Node: "test"}}
		get := app.CatalogCommand{Kind: "businesses", Action: "get", Subject: subject, BusinessID: a.ID, ID: a.ID}
		assertBusiness := func() {
			t.Helper()
			result, err := catalog.Workspace(ctx, issuer, get)
			business, ok := result.(domain.CatalogItem)
			if err != nil || !ok || business.ID != a.ID || business.Name != a.Name {
				t.Fatalf("open workspace: %+v %v", result, err)
			}
		}
		assertBusiness()
		departmentName := "Отдел на время сбоя"
		createDepartment := app.CatalogCommand{Kind: "departments", Action: "create", Subject: subject, BusinessID: a.ID, Key: platform.UUID(), Input: app.CatalogInput{Name: &departmentName}}
		value, err := catalog.Workspace(ctx, issuer, createDepartment)
		if err != nil {
			t.Fatal(err)
		}
		department, ok := value.(domain.CatalogItem)
		if !ok {
			t.Fatalf("create department returned %+v", value)
		}
		workspaceOwner, err := pgx.ConnectConfig(ctx, ownerConfig.Copy())
		if err != nil {
			t.Fatal(err)
		}
		defer workspaceOwner.Close(ctx)

		// Stop connections to the disposable registry database only. The workspace shares the cluster.
		registryConfig := ownerRegistry.Config().Copy()
		registryConfig.Database = "postgres"
		admin, err := pgx.ConnectConfig(ctx, registryConfig)
		if err != nil {
			t.Fatal(err)
		}
		defer admin.Close(ctx)
		registryDB := pgx.Identifier{ownerRegistry.Config().Database}.Sanitize()
		if _, err := admin.Exec(ctx, "ALTER DATABASE "+registryDB+" ALLOW_CONNECTIONS false"); err != nil {
			t.Fatal(err)
		}
		defer func() {
			if _, err := admin.Exec(ctx, "ALTER DATABASE "+registryDB+" ALLOW_CONNECTIONS true"); err != nil {
				t.Error(err)
			}
		}()
		db.Pool.Reset()
		if err := db.Pool.Ping(ctx); err == nil {
			t.Fatal("expected registry to reject connections")
		}
		assertBusiness()
		tree := app.CatalogCommand{Kind: "departments", Action: "tree", Subject: subject, BusinessID: a.ID}
		result, err := catalog.Workspace(ctx, issuer, tree)
		departments, ok := result.(app.CatalogList)
		if err != nil || !ok || len(departments.Items) != 1 || departments.Items[0].ID != department.ID {
			t.Fatalf("read departments during outage: %+v %v", result, err)
		}
		createDepartment.Key = platform.UUID()
		if result, err := catalog.Workspace(ctx, issuer, createDepartment); err == nil || result != nil {
			t.Fatalf("workspace write during outage: %+v %v", result, err)
		}
		foreign := get
		foreign.Subject = platform.UUID()
		if result, err := catalog.Workspace(ctx, issuer, foreign); err == nil || result != nil {
			t.Fatalf("another account used the saved route: %+v %v", result, err)
		}
		cold := app.EnterpriseCatalogService{Catalogs: &pg.EnterpriseCatalogs{Registry: db, Node: "test"}}
		if result, err := cold.Workspace(ctx, issuer, get); err == nil || result != nil {
			t.Fatalf("cold instance resolved a workspace: %+v %v", result, err)
		}
		// The confirmation in the workspace is still authoritative for a known route.
		if _, err := workspaceOwner.Exec(ctx, "UPDATE ecosystem.ownership SET subject=$1 WHERE enterprise_id=$2", foreign.Subject, a.ID); err != nil {
			t.Fatal(err)
		}
		if result, err := catalog.Workspace(ctx, issuer, get); !errors.Is(err, app.ErrWorkspaceNotFound) || result != nil {
			t.Fatalf("previous owner still reads the workspace: %+v %v", result, err)
		}
		if _, err := workspaceOwner.Exec(ctx, "UPDATE ecosystem.ownership SET subject=$1 WHERE enterprise_id=$2", subject, a.ID); err != nil {
			t.Fatal(err)
		}
		if _, err := admin.Exec(ctx, "ALTER DATABASE "+registryDB+" ALLOW_CONNECTIONS true"); err != nil {
			t.Fatal(err)
		}
		assertBusiness()
	})
}
