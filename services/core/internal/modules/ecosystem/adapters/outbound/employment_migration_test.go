package outbound

import (
	"context"
	"errors"
	"os"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/stdlib"
	"neiroot/internal/platform"
)

// Use the same isolated cluster as TestEnterpriseRealPostgres. Never migrate
// the database named in the environment variable itself.
func TestEmploymentMigration(t *testing.T) {
	url := os.Getenv("ENTERPRISE_TEST_PROVISION_URL")
	if url == "" || os.Getenv("ENTERPRISE_TEST_REGISTRY_URL") == "" {
		t.Skip("requires isolated PostgreSQL with core_app")
	}
	ctx := context.Background()
	admin, err := pgx.Connect(ctx, url)
	if err != nil {
		t.Fatal(err)
	}
	defer admin.Close(ctx)
	name := "employment_test_" + strings.ReplaceAll(platform.UUID(), "-", "")
	if _, err = admin.Exec(ctx, "CREATE DATABASE "+name); err != nil {
		t.Fatal(err)
	}
	defer func() {
		if _, err := admin.Exec(ctx, "DROP DATABASE "+name); err != nil {
			t.Error(err)
		}
	}()
	cfg := admin.Config().Copy()
	cfg.Database = name
	db := stdlib.OpenDB(*cfg)
	defer db.Close()
	db.SetMaxOpenConns(1)
	g, err := enterpriseMigrationProvider(db)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = g.UpTo(ctx, 10); err != nil {
		t.Fatal(err)
	}
	const tenant = "10000000-0000-4000-8000-000000000001"
	exec := func(q string) {
		t.Helper()
		if _, err := db.ExecContext(ctx, q); err != nil {
			t.Fatal(err)
		}
	}
	reject := func(code, q string) {
		t.Helper()
		_, err := db.ExecContext(ctx, q)
		var pe *pgconn.PgError
		if !errors.As(err, &pe) || pe.Code != code {
			t.Fatalf("expected %s, got %v", code, err)
		}
	}
	count := func(want int, q string) {
		t.Helper()
		var n int
		if err := db.QueryRowContext(ctx, q).Scan(&n); err != nil || n != want {
			t.Fatalf("%s: got %d want %d: %v", q, n, want, err)
		}
	}
	exec("SET app.tenant_id='" + tenant + "'")
	exec(`INSERT INTO ecosystem.ownership(enterprise_id,issuer,subject) VALUES ('` + tenant + `','issuer','owner');
 INSERT INTO ecosystem.employees(id,tenant_id) VALUES ('00000000-0000-4000-8000-000000000002','` + tenant + `');
 INSERT INTO settings.memberships(tenant_id,employee_id,role) SELECT tenant_id,id,'user' FROM ecosystem.employees;
 INSERT INTO ecosystem.enterprise_employee_assignments SELECT tenant_id,id FROM ecosystem.employees;
 INSERT INTO settings.invitations(id,tenant_id,employee_id,token_hash,email,expires_at)
 SELECT gen_random_uuid(),tenant_id,id,repeat('a',64),'test@example.invalid',now()+interval '1 day' FROM ecosystem.employees;
 INSERT INTO ecosystem.assignment_operations(tenant_id,operation_id,actor,request,state)
 SELECT tenant_id,gen_random_uuid(),'actor','{}','awaiting_account' FROM ecosystem.employees;
 INSERT INTO ecosystem.departments(id,tenant_id,business_id,name,position,created_at)
 VALUES(gen_random_uuid(),'` + tenant + `','` + tenant + `','Sales',0,now())`)
	// An unused expansion must be reversible without losing legacy records.
	if _, err = g.Up(ctx); err != nil {
		t.Fatal(err)
	}
	if _, err = g.DownTo(ctx, 10); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 2; i++ {
		if _, err = g.Up(ctx); err != nil {
			t.Fatal(err)
		}
	}
	if v, err := g.GetDBVersion(ctx); err != nil || v != workspaceSchemaVersion {
		t.Fatalf("version %d: %v", v, err)
	}
	// Connect with the restricted runtime credentials. The provisioner need not
	// be a superuser or a member of core_app.
	owner := db
	app, err := pgx.ParseConfig(os.Getenv("ENTERPRISE_TEST_REGISTRY_URL"))
	if err != nil {
		t.Fatal(err)
	}
	runtime := cfg.Copy()
	runtime.User, runtime.Password = app.User, app.Password
	db = stdlib.OpenDB(*runtime)
	defer db.Close()
	db.SetMaxOpenConns(1)
	exec("SET app.tenant_id='" + tenant + "'")
	count(1, "SELECT count(*) FROM settings.invitations WHERE period_id IS NULL AND revoked_at IS NULL")
	count(1, "SELECT count(*) FROM ecosystem.enterprise_employee_assignments")
	count(1, "SELECT count(*) FROM settings.memberships WHERE role='user' AND NOT access_revoked")
	count(1, "SELECT count(*) FROM ecosystem.assignment_operations WHERE state='awaiting_account'")
	count(0, "SELECT count(*) FROM ecosystem.employment_periods")
	const period = "INSERT INTO ecosystem.employment_periods(tenant_id,id,employee_id,started_at) SELECT tenant_id,gen_random_uuid(),id,NULL FROM ecosystem.employees"
	exec(period)
	reject("23505", period)
	exec("INSERT INTO ecosystem.positions SELECT tenant_id,gen_random_uuid(),n FROM ecosystem.employees CROSS JOIN unnest(ARRAY['Manager','Director']) n")
	const assign = "INSERT INTO ecosystem.work_assignments(tenant_id,id,period_id,department_id,position_id,state) SELECT p.tenant_id,gen_random_uuid(),p.id,d.id,j.id,'active' FROM ecosystem.employment_periods p CROSS JOIN ecosystem.departments d CROSS JOIN ecosystem.positions j"
	exec(assign)
	reject("23505", assign)
	for _, q := range []string{strings.Replace(assign, "d.id,j.id", "NULL,j.id", 1), strings.Replace(assign, "d.id,j.id", "d.id,NULL", 1) + " LIMIT 1"} {
		exec(q)
		reject("23505", q)
	}
	reject("23514", strings.Replace(assign, "d.id,j.id", "NULL,NULL", 1))
	exec("UPDATE ecosystem.work_assignments SET state='suspended' WHERE department_id IS NOT NULL")
	exec(assign)
	reject("23503", "UPDATE ecosystem.employment_periods SET is_open=false")
	exec("INSERT INTO settings.period_roles SELECT tenant_id,id,employee_id,'user' FROM ecosystem.employment_periods")
	exec("UPDATE settings.invitations SET period_id=(SELECT id FROM ecosystem.employment_periods)")
	reject("23503", "UPDATE settings.invitations SET period_id=gen_random_uuid()")
	count(1, "SELECT count(*) FROM settings.invitations WHERE period_id IS NOT NULL")
	exec("INSERT INTO settings.work_restrictions SELECT tenant_id,gen_random_uuid(),period_id FROM settings.period_roles")
	exec("SET app.tenant_id='20000000-0000-4000-8000-000000000001'")
	count(0, "SELECT count(*) FROM ecosystem.work_assignments")
	count(0, "SELECT count(*) FROM settings.work_restrictions")
	reject("42501", "INSERT INTO ecosystem.positions VALUES ('"+tenant+"',gen_random_uuid(),'Hidden')")
	exec("SET app.tenant_id='" + tenant + "'")
	exec("INSERT INTO ecosystem.employment_operations(tenant_id,id,kind,period_id,initiator,state) SELECT tenant_id,gen_random_uuid(),'transfer',id,'actor','pending' FROM ecosystem.employment_periods")
	const attempt = "INSERT INTO ecosystem.transfer_attempts SELECT tenant_id,id,1,period_id,'actor','reserved' FROM ecosystem.employment_operations"
	exec(attempt)
	reject("23505", strings.Replace(attempt, ",1,", ",2,", 1))
	exec("UPDATE ecosystem.transfer_attempts SET state='blocked'")
	exec(strings.Replace(attempt, ",1,", ",2,", 1))
	exec("UPDATE ecosystem.transfer_attempts SET state='committed' WHERE attempt=2")
	exec("INSERT INTO settings.work_permissions(tenant_id,object_kind,object_id,hire) SELECT tenant_id,'department',id,true FROM ecosystem.departments")
	count(1, "SELECT count(*) FROM settings.work_permissions WHERE hire AND NOT dismiss")
	exec("INSERT INTO ecosystem.work_name_history(tenant_id,id,position_id,name) SELECT tenant_id,gen_random_uuid(),id,name FROM ecosystem.positions")
	count(2, "SELECT count(*) FROM ecosystem.work_name_history")
	exec("UPDATE ecosystem.work_assignments SET state='ended',ended_at=now()")
	exec("UPDATE ecosystem.employment_periods SET is_open=false,ended_at=now()")
	reject("23503", assign)
	exec(period)
	count(1, "SELECT count(*) FROM ecosystem.employment_periods WHERE NOT is_open AND started_at IS NULL")
	count(1, "SELECT count(*) FROM ecosystem.employment_periods WHERE is_open")
	count(7, "SELECT count(*) FROM ecosystem.work_assignments WHERE state='ended'")
	db = owner
	exec("SET app.tenant_id='" + tenant + "'")
	if _, err = g.DownTo(ctx, 10); err == nil || !strings.Contains(err.Error(), "Cannot remove populated") {
		t.Fatalf("unsafe downgrade: %v", err)
	}
	count(2, "SELECT count(*) FROM ecosystem.employment_periods")
	count(10, "SELECT count(*) FROM pg_class WHERE relname IN ('positions','employment_periods','work_assignments','work_name_history','employment_operations','employment_commands','transfer_attempts','period_roles','work_restrictions','work_permissions') AND relrowsecurity AND relforcerowsecurity")
}
