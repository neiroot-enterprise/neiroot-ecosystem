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

func (r *Repository) ActivePositionNameTaken(ctx context.Context, tenant, exceptID, name string) (bool, error) {
	var taken bool
	err := r.DB.Q(ctx).QueryRow(ctx, `SELECT EXISTS (
		SELECT 1 FROM ecosystem.positions WHERE tenant_id=$1 AND NOT archived
		AND id IS DISTINCT FROM NULLIF($2,'')::uuid
		AND lower(trim(regexp_replace(name, '[[:space:]]+', ' ', 'g'))) =
		    lower(trim(regexp_replace($3::text, '[[:space:]]+', ' ', 'g')))
	)`, tenant, exceptID, name).Scan(&taken)
	return taken, err
}

func (r *Repository) WritePosition(ctx context.Context, tenant, id, action, name string) (app.Position, error) {
	var p app.Position
	if r.workspaceBusiness.Archived {
		return p, platform.Fail(409, "archived", "Предприятие в архиве.")
	}
	db := r.DB.Q(ctx)
	var row pgx.Row
	switch action {
	case "create":
		row = db.QueryRow(ctx, "INSERT INTO ecosystem.positions(tenant_id,id,name) VALUES($1,gen_random_uuid(),$2) RETURNING id,name,archived", tenant, name)
	case "restore":
		row = db.QueryRow(ctx, "UPDATE ecosystem.positions SET archived=false WHERE tenant_id=$1 AND id=$2 RETURNING id,name,archived", tenant, id)
	case "update":
		row = db.QueryRow(ctx, "UPDATE ecosystem.positions SET name=CASE WHEN archived THEN name ELSE $3 END WHERE tenant_id=$1 AND id=$2 RETURNING id,name,archived", tenant, id, name)
	default:
		return p, platform.Fail(400, "invalid_action", "Неизвестная операция с должностью.")
	}
	err := row.Scan(&p.ID, &p.Name, &p.Archived)
	if errors.Is(err, pgx.ErrNoRows) {
		return p, platform.Fail(404, "position_not_found", "Должность не найдена.")
	}
	if err == nil && action == "update" && p.Archived {
		return p, platform.Fail(409, "archived", "Должность в архиве.")
	}
	if err == nil {
		err = r.recordWorkName(ctx, tenant, p.ID, p.Name, false)
	}
	return p, err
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

func (r *Repository) GetPosition(ctx context.Context, tenant, id string) (app.Position, error) {
	var p app.Position
	err := r.DB.Q(ctx).QueryRow(ctx, "SELECT id,name,archived FROM ecosystem.positions WHERE tenant_id=$1 AND id=$2", tenant, id).Scan(&p.ID, &p.Name, &p.Archived)
	if errors.Is(err, pgx.ErrNoRows) {
		err = platform.Fail(404, "position_not_found", "Должность не найдена.")
	}
	return p, err
}

func (r *Repository) ListPositions(ctx context.Context, q app.CatalogCommand) (app.PositionPage, error) {
	page := app.PositionPage{Items: []app.Position{}, Limit: q.Limit, Offset: q.Offset}
	db := r.DB.Q(ctx)
	const category = ` FROM ecosystem.positions WHERE tenant_id=$1 AND ($2='all' OR archived=($2='archived'))`
	const match = `strpos(lower(name),lower($3))>0`
	if err := db.QueryRow(ctx, "SELECT count(*), count(*) FILTER(WHERE "+match+")"+category, q.Tenant, q.Status, q.Search).Scan(&page.CategoryTotal, &page.Total); err != nil {
		return page, err
	}
	rows, err := db.Query(ctx, "SELECT id,name,archived"+category+" AND "+match+" ORDER BY lower(name),id LIMIT $4 OFFSET $5", q.Tenant, q.Status, q.Search, q.Limit, q.Offset)
	if err != nil {
		return page, err
	}
	defer rows.Close()
	for rows.Next() {
		var p app.Position
		if err := rows.Scan(&p.ID, &p.Name, &p.Archived); err != nil {
			return page, err
		}
		page.Items = append(page.Items, p)
	}
	return page, rows.Err()
}
