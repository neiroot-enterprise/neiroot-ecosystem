package outbound

import (
	"context"
	"github.com/jackc/pgx/v5"
	"neiroot/internal/platform"

	app "neiroot/services/core/internal/modules/ecosystem/application"
)

func (r WorkspaceEmployees) EmploymentFacts(ctx context.Context, tenant, employee string) (app.EmploymentFacts, error) {
	var facts app.EmploymentFacts
	rows, err := r.DB.Q(ctx).Query(ctx, `WITH RECURSIVE live_departments(id) AS (
 SELECT id FROM ecosystem.departments WHERE tenant_id=$1 AND parent_id IS NULL AND NOT archived
 UNION ALL SELECT d.id FROM ecosystem.departments d JOIN live_departments l ON d.parent_id=l.id
 WHERE d.tenant_id=$1 AND NOT d.archived
 )
 SELECT p.id::text,coalesce(a.id::text,''),coalesce(a.department_id::text,''),coalesce(a.position_id::text,'')
 FROM ecosystem.employment_periods p
 LEFT JOIN ecosystem.work_assignments a ON a.tenant_id=p.tenant_id AND a.period_id=p.id AND a.state='active'
 AND (a.department_id IS NULL OR EXISTS (SELECT 1 FROM live_departments d WHERE d.id=a.department_id))
 AND (a.position_id IS NULL OR EXISTS (SELECT 1 FROM ecosystem.positions j WHERE j.tenant_id=p.tenant_id AND j.id=a.position_id AND NOT j.archived))
 WHERE p.tenant_id=$1 AND p.employee_id=$2 AND p.is_open ORDER BY a.id`, tenant, employee)
	if err != nil {
		return facts, err
	}
	defer rows.Close()
	for rows.Next() {
		var placement app.EmploymentPlacement
		if err := rows.Scan(&facts.Period, &placement.ID, &placement.Department, &placement.Position); err != nil {
			return app.EmploymentFacts{}, err
		}
		if placement.ID != "" {
			facts.Placements = append(facts.Placements, placement)
		}
	}
	return facts, rows.Err()
}

func (r WorkspaceEmployees) LockEmploymentFacts(ctx context.Context) error {
	_, err := r.DB.Q(ctx).Exec(ctx, "LOCK TABLE ecosystem.employment_periods, ecosystem.work_assignments, ecosystem.positions IN SHARE MODE")
	return err
}

func (r WorkspaceEmployees) ActiveDepartmentPath(ctx context.Context, tenant, id string) ([]string, error) {
	rows, err := r.DB.Q(ctx).Query(ctx, `WITH RECURSIVE tree AS (
 SELECT id, ARRAY[id] AS path FROM ecosystem.departments WHERE tenant_id=$1 AND parent_id IS NULL AND NOT archived
 UNION ALL SELECT d.id,t.path||d.id FROM ecosystem.departments d JOIN tree t ON t.id=d.parent_id WHERE d.tenant_id=$1 AND NOT d.archived
 ) SELECT unnest(path)::text FROM tree WHERE id=$2`, tenant, id)
	if err != nil {
		return nil, err
	}
	path, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err == nil && len(path) == 0 {
		return nil, platform.Fail(404, "department_not_found", "Отдел не найден.")
	}
	return path, err
}

func (r WorkspaceEmployees) HasEmploymentHistory(ctx context.Context, tenant, employee string) (bool, error) {
	var exists bool
	err := r.DB.Q(ctx).QueryRow(ctx, `SELECT EXISTS (SELECT FROM ecosystem.employment_periods WHERE tenant_id=$1 AND employee_id=$2)`, tenant, employee).Scan(&exists)
	return exists, err
}

func (r WorkspaceEmployees) OwnerIdentity(ctx context.Context, tenant string) (string, string, error) {
	var issuer, subject string
	err := r.DB.Q(ctx).QueryRow(ctx, `SELECT issuer,subject FROM ecosystem.ownership WHERE enterprise_id=$1`, tenant).Scan(&issuer, &subject)
	return issuer, subject, err
}

func (r WorkspaceEmployees) RestoresOwnerWithoutPosition(ctx context.Context, tenant, department, employee string) (bool, error) {
	var changes bool
	err := r.DB.Q(ctx).QueryRow(ctx, `WITH RECURSIVE restored(id) AS (
		SELECT id FROM ecosystem.departments WHERE tenant_id=$1 AND id=$2 AND archived
		UNION ALL SELECT d.id FROM ecosystem.departments d JOIN restored p ON p.id=d.parent_id
		WHERE d.tenant_id=$1 AND NOT d.archived
	) SELECT EXISTS (SELECT FROM ecosystem.work_assignments a
	JOIN restored r ON r.id=a.department_id
	JOIN ecosystem.employment_periods p ON p.tenant_id=a.tenant_id AND p.id=a.period_id
	JOIN ecosystem.positions j ON j.tenant_id=a.tenant_id AND j.id=a.position_id
	WHERE a.tenant_id=$1 AND p.employee_id=$3 AND p.is_open AND a.state IN ('active','suspended') AND j.archived)`, tenant, department, employee).Scan(&changes)
	return changes, err
}
