package outbound

import (
	"context"
	"encoding/json"
	"errors"
	"github.com/jackc/pgx/v5"
	"neiroot/internal/platform"
	app "neiroot/services/core/internal/modules/ecosystem/application"
)

func (r *Repository) PositionForArchive(ctx context.Context, tenant, id string) (app.Position, bool, error) {
	if r.workspaceBusiness.Archived {
		return app.Position{}, false, platform.Fail(409, "archived", "Предприятие в архиве.")
	}
	var p app.Position
	var occupied bool
	db := r.DB.Q(ctx)
	if _, err := db.Exec(ctx, "LOCK TABLE ecosystem.work_assignments IN SHARE MODE"); err != nil {
		return p, false, err
	}
	err := db.QueryRow(ctx, `SELECT p.id,p.name,p.archived,EXISTS(SELECT 1 FROM ecosystem.work_assignments a WHERE a.tenant_id=p.tenant_id AND a.position_id=p.id AND a.state='active') FROM ecosystem.positions p WHERE p.tenant_id=$1 AND p.id=$2 FOR UPDATE OF p`, tenant, id).Scan(&p.ID, &p.Name, &p.Archived, &occupied)
	if errors.Is(err, pgx.ErrNoRows) {
		err = platform.Fail(404, "position_not_found", "Должность не найдена.")
	}
	return p, occupied, err
}

func (r *Repository) MarkPositionArchived(ctx context.Context, tenant, id string) error {
	_, err := r.DB.Q(ctx).Exec(ctx, "UPDATE ecosystem.positions SET archived=true WHERE tenant_id=$1 AND id=$2", tenant, id)
	return err
}

func (r *Repository) ArchivedPositionResult(ctx context.Context, tenant, actor, key, id string) (*app.Position, error) {
	var p app.Position
	found, err := r.ReadEmploymentCommand(ctx, tenant, actor, key, "position-archive:"+id, &p)
	if err != nil || !found {
		return nil, err
	}
	return &p, nil
}

func (r *Repository) ReadEmploymentCommand(ctx context.Context, tenant, actor, key, expected string, dest any) (bool, error) {
	var fingerprint string
	var result []byte
	err := r.DB.Q(ctx).QueryRow(ctx, "SELECT fingerprint,result FROM ecosystem.employment_commands WHERE tenant_id=$1 AND actor=$2 AND request_key=$3", tenant, actor, key).Scan(&fingerprint, &result)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	if fingerprint != expected {
		return false, platform.Fail(409, "idempotency_conflict", "Ключ уже использован для другого запроса.")
	}
	return true, json.Unmarshal(result, dest)
}

func (r *Repository) SavePositionResult(ctx context.Context, tenant, actor, key string, p app.Position) error {
	return r.SaveEmploymentCommand(ctx, tenant, actor, key, "position_archive", "position-archive:"+p.ID, p)
}

func (r *Repository) SaveEmploymentCommand(ctx context.Context, tenant, actor, key, kind, fingerprint string, value any) error {
	result, err := json.Marshal(value)
	if err != nil {
		return err
	}
	_, err = r.DB.Q(ctx).Exec(ctx, `WITH operation AS (
 INSERT INTO ecosystem.employment_operations(tenant_id,id,kind,initiator,completed_by,state,result)
 VALUES($1,gen_random_uuid(),$6,$2,$2,'completed',$5) RETURNING id)
 INSERT INTO ecosystem.employment_commands(tenant_id,actor,request_key,fingerprint,operation_id,result)
 SELECT $1,$2,$3,$4,id,$5 FROM operation`, tenant, actor, key, fingerprint, result, kind)
	return err
}
