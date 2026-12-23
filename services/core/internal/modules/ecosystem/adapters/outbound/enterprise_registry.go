package outbound

import (
	"context"
	"errors"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"neiroot/internal/platform"
	app "neiroot/services/core/internal/modules/ecosystem/application"
	"strings"
)

func enterpriseNameConflict(err error) bool {
	var pg *pgconn.PgError
	return errors.As(err, &pg) && pg.Code == "23505" && pg.ConstraintName == "enterprise_active_name"
}

func nameConflictError() error {
	return platform.Fail(409, "enterprise_name_taken", "В вашей экосистеме уже есть действующее предприятие с таким названием.")
}

const takenNameSQL = `SELECT EXISTS (SELECT 1 FROM ecosystem.enterprise_registry
 WHERE ecosystem_id=$1 AND NOT archived AND schema_version IS NOT NULL
 AND ecosystem.enterprise_name_key(name)=ecosystem.enterprise_name_key($2))`

type EnterpriseRegistry struct {
	Pool *pgxpool.Pool
	Node string
}

func (r EnterpriseRegistry) Reserve(ctx context.Context, issuer, subject, key, name string) (app.EnterpriseReservation, error) {
	id := platform.UUID()
	database := "enterprise_" + strings.ReplaceAll(id, "-", "")
	var reservation app.EnterpriseReservation
	// Do not reserve a database for a known duplicate. A replay must still
	// reach its original reservation, even after an archive or a rename.
	var taken bool
	err := r.Pool.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM ecosystem.enterprise_registry e
 WHERE e.ecosystem_id=p.id AND NOT e.archived AND e.schema_version IS NOT NULL
 AND ecosystem.enterprise_name_key(e.name)=ecosystem.enterprise_name_key($3)) AND NOT EXISTS (
 SELECT 1 FROM ecosystem.enterprise_registry WHERE ecosystem_id=p.id AND request_key=$4)
 FROM ecosystem.personal_ecosystems p WHERE issuer=$1 AND subject=$2 AND p.name IS NOT NULL`, issuer, subject, name, key).Scan(&taken)
	if errors.Is(err, pgx.ErrNoRows) {
		return reservation, app.ErrEnterpriseOnboardingRequired
	}
	if err != nil {
		return reservation, err
	}
	if taken {
		return reservation, app.ErrEnterpriseNameTaken
	}
	err = r.Pool.QueryRow(ctx, `INSERT INTO ecosystem.enterprise_registry AS e
        (id,ecosystem_id,request_key,name,request_name,node_id,database_name)
        SELECT $1,p.id,$2,$3,$3,$4,$5 FROM ecosystem.personal_ecosystems p
        WHERE issuer=$6 AND subject=$7 AND name IS NOT NULL
        ON CONFLICT(ecosystem_id,request_key) DO UPDATE SET request_key=excluded.request_key
        RETURNING e.id,e.request_name,e.node_id,e.database_name`, id, key, name, r.Node, database, issuer, subject).
		Scan(&reservation.ID, &reservation.Name, &reservation.Node, &reservation.Database)
	if errors.Is(err, pgx.ErrNoRows) {
		err = app.ErrEnterpriseOnboardingRequired
	}
	return reservation, err
}

func (r EnterpriseRegistry) Publish(ctx context.Context, id string, prepare func() (int64, error)) error {
	return pgx.BeginFunc(ctx, r.Pool, func(tx pgx.Tx) error {
		var ready bool
		err := tx.QueryRow(ctx, `SELECT schema_version IS NOT NULL FROM ecosystem.enterprise_registry WHERE id=$1 FOR UPDATE`, id).Scan(&ready)
		if err != nil || ready {
			return err
		}
		version, err := prepare()
		if err != nil {
			return err
		}
		_, err = tx.Exec(ctx, `UPDATE ecosystem.enterprise_registry SET schema_version=$2 WHERE id=$1`, id, version)
		if enterpriseNameConflict(err) {
			return app.ErrEnterpriseNameTaken
		}
		return err
	})
}
