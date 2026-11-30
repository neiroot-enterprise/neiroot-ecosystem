package main

import (
	"context"
	"errors"
	"os"
	"sync"
	"testing"

	"github.com/jackc/pgx/v5"
	"neiroot/internal/platform"
	"neiroot/internal/platform/storage"
	pg "neiroot/services/core/internal/modules/company/adapters/outbound"
	app "neiroot/services/core/internal/modules/company/application"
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
	checkStatus := func(err error, status int) {
		t.Helper()
		var apiErr *platform.Error
		if !errors.As(err, &apiErr) || apiErr.Status != status {
			t.Fatalf("expected %d, got %v", status, err)
		}
	}
	_, err = create(keyA, "А")
	checkStatus(err, 403)
	var ecosystem string
	err = db.Pool.QueryRow(ctx, "INSERT INTO company.personal_ecosystems(issuer,subject) VALUES($1,$2) RETURNING id", issuer, subject).Scan(&ecosystem)
	if err != nil {
		t.Fatal(err)
	}
	_, err = create(keyA, "А")
	checkStatus(err, 403)
	if _, err = db.Pool.Exec(ctx, "UPDATE company.personal_ecosystems SET name='Test' WHERE id=$1", ecosystem); err != nil {
		t.Fatal(err)
	}
	_, err = service.Create(ctx, "other-issuer", subject, keyA, "А")
	checkStatus(err, 403)
	// Simulate an unavailable provisioning connection after durable reservation.
	broken := service
	broken.Workspaces = pg.EnterpriseDatabases{Node: "test"}
	if _, err = broken.Create(ctx, issuer, subject, keyA, "А"); err == nil {
		t.Fatal("expected preparation failure")
	}
	var reservedID, databaseA string
	err = db.Pool.QueryRow(ctx, "SELECT id,database_name FROM company.enterprise_registry WHERE ecosystem_id=$1 AND request_key=$2 AND schema_version IS NULL", ecosystem, keyA).Scan(&reservedID, &databaseA)
	if err != nil {
		t.Fatal(err)
	}
	broken.Workspaces = interruptedPreparation{provision}
	if _, err = broken.Create(ctx, issuer, subject, keyA, "А"); err == nil {
		t.Fatal("expected publication interruption")
	}
	var count int
	err = db.Pool.QueryRow(ctx, "SELECT count(*) FROM company.owned_enterprises WHERE ecosystem_id=$1", ecosystem).Scan(&count)
	if err != nil || count != 0 {
		t.Fatalf("premature publication: %d %v", count, err)
	}
	a, err := create(keyA, "А")
	if err != nil || a.ID != reservedID {
		t.Fatalf("resume: %v %v", a, err)
	}
	again, err := create(keyA, "А")
	if err != nil || again != a {
		t.Fatalf("lost response retry: %v %v", again, err)
	}
	_, err = create(keyA, "Changed")
	checkStatus(err, 409)
	const callers = 6
	var group sync.WaitGroup
	var results [callers]app.Enterprise
	var errs [callers]error
	for i := range callers {
		group.Go(func() { results[i], errs[i] = create(keyB, "Б") })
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
		err = db.Pool.QueryRow(ctx, "SELECT database_name,schema_version FROM company.enterprise_registry WHERE id=$1 AND node_id='test'", enterprise.ID).Scan(&database, &version)
		if err != nil || version < 1 || (database == databaseA) != (enterprise.ID == a.ID) {
			t.Fatalf("placement: %s %d %v", database, version, err)
		}
		cfg := db.Pool.Config().ConnConfig.Copy()
		cfg.Database = database
		workspace, err := pgx.ConnectConfig(ctx, cfg)
		if err != nil {
			t.Fatal(err)
		}
		var localID, localIssuer, localSubject string
		err = workspace.QueryRow(ctx, "SELECT enterprise_id,issuer,subject,(SELECT count(*) FROM company.employees) FROM company.ownership").Scan(&localID, &localIssuer, &localSubject, &count)
		workspace.Close(ctx)
		if err != nil || localID != enterprise.ID || localIssuer != issuer || localSubject != subject || count != 0 {
			t.Fatalf("workspace: %s %s %s %d %v", localID, localIssuer, localSubject, count, err)
		}
	}
	err = db.Pool.QueryRow(ctx, "SELECT count(*) FROM company.owned_enterprises WHERE ecosystem_id=$1 AND role='owner'", ecosystem).Scan(&count)
	if err != nil || count != 2 {
		t.Fatalf("published ownerships: %d %v", count, err)
	}
}
