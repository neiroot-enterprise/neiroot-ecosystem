package outbound

import (
	"context"
	"errors"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"neiroot/internal/platform"
	app "neiroot/services/core/internal/modules/ecosystem/application"
	"strings"
)

type EnterpriseRegistry struct {
	Pool *pgxpool.Pool
	Node string
}

func (r EnterpriseRegistry) Reserve(ctx context.Context, issuer, subject, key, name string) (app.EnterpriseReservation, error) {
	id := platform.UUID()
	database := "enterprise_" + strings.ReplaceAll(id, "-", "")
	var reservation app.EnterpriseReservation
	err := r.Pool.QueryRow(ctx, `INSERT INTO ecosystem.enterprise_registry AS e
        (id,ecosystem_id,request_key,name,node_id,database_name)
        SELECT $1,p.id,$2,$3,$4,$5 FROM ecosystem.personal_ecosystems p
        WHERE issuer=$6 AND subject=$7 AND name IS NOT NULL
        ON CONFLICT(ecosystem_id,request_key) DO UPDATE SET request_key=excluded.request_key
        RETURNING e.id,e.name,e.node_id,e.database_name`, id, key, name, r.Node, database, issuer, subject).
		Scan(&reservation.ID, &reservation.Name, &reservation.Node, &reservation.Database)
	if errors.Is(err, pgx.ErrNoRows) {
		err = platform.Fail(403, "onboarding_required", "Сначала задайте название личной экосистемы.")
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
		return err
	})
}
