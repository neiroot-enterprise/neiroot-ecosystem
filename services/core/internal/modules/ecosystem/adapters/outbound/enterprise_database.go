package outbound

import (
	"context"
	"database/sql"
	"embed"
	"errors"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/stdlib"
	"github.com/pressly/goose/v3"
	"io/fs"
	app "neiroot/services/core/internal/modules/ecosystem/application"
)

//go:embed enterprise_migrations/*.sql
var enterpriseMigrations embed.FS

type EnterpriseDatabases struct {
	AdminURL, Node string
}

func (d EnterpriseDatabases) Prepare(ctx context.Context, r app.EnterpriseReservation, issuer, subject string) (int64, error) {
	if d.AdminURL == "" || r.Node != d.Node {
		return 0, errors.New("enterprise database node unavailable")
	}
	cfg, err := pgx.ParseConfig(d.AdminURL)
	if err != nil {
		return 0, err
	}
	admin, err := pgx.ConnectConfig(ctx, cfg)
	if err != nil {
		return 0, err
	}
	defer admin.Close(context.Background())
	// Keep preparation serialized on the target node even if the registry connection drops.
	if _, err = admin.Exec(ctx, "SELECT pg_advisory_lock(hashtextextended($1,0))", r.Database); err != nil {
		return 0, err
	}
	var mine bool
	err = admin.QueryRow(ctx, "SELECT datdba=current_user::regrole::oid FROM pg_database WHERE datname=$1", r.Database).Scan(&mine)
	database := pgx.Identifier{r.Database}.Sanitize()
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		if _, err = admin.Exec(ctx, "CREATE DATABASE "+database+" TEMPLATE template0 ALLOW_CONNECTIONS false"); err != nil {
			return 0, err
		}
	case err != nil:
		return 0, err
	case !mine:
		return 0, errors.New("enterprise database owner mismatch")
	}
	if _, err = admin.Exec(ctx, "REVOKE ALL ON DATABASE "+database+" FROM PUBLIC"); err != nil {
		return 0, err
	}
	if _, err = admin.Exec(ctx, "GRANT CONNECT ON DATABASE "+database+" TO core_app"); err != nil {
		return 0, err
	}
	if _, err = admin.Exec(ctx, "ALTER DATABASE "+database+" ALLOW_CONNECTIONS true"); err != nil {
		return 0, err
	}
	cfg.Database = r.Database
	db := stdlib.OpenDB(*cfg)
	defer db.Close()
	provider, err := enterpriseMigrationProvider(db)
	if err != nil {
		return 0, err
	}
	if _, err = provider.Up(ctx); err != nil {
		return 0, err
	}
	result, err := db.ExecContext(ctx, `INSERT INTO ecosystem.ownership AS o(enterprise_id,issuer,subject)
        VALUES ($1,$2,$3) ON CONFLICT(singleton) DO UPDATE SET enterprise_id=excluded.enterprise_id
        WHERE (o.enterprise_id,o.issuer,o.subject)=(excluded.enterprise_id,excluded.issuer,excluded.subject)`, r.ID, issuer, subject)
	if err != nil {
		return 0, err
	}
	rows, err := result.RowsAffected()
	if err != nil {
		return 0, err
	}
	if rows != 1 {
		return 0, errors.New("enterprise identity mismatch")
	}
	return provider.GetDBVersion(ctx)
}

func enterpriseMigrationProvider(db *sql.DB) (*goose.Provider, error) {
	migrations, err := fs.Sub(enterpriseMigrations, "enterprise_migrations")
	if err != nil {
		return nil, err
	}
	return goose.NewProvider(goose.DialectPostgres, db, migrations)
}
