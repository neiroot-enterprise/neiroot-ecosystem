package outbound

import (
	"context"
	"errors"
	"github.com/jackc/pgx/v5"
	"neiroot/internal/platform"
	"neiroot/internal/platform/storage"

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

// RestoreBranch includes empty departments so the version also tracks tree changes.
func (r WorkspaceEmployees) RestoreBranch(ctx context.Context, tenant, department string) ([]app.RestoreBranchRow, error) {
	rows, err := r.DB.Q(ctx).Query(ctx, `WITH RECURSIVE branch AS (
 SELECT id,parent_id,name FROM ecosystem.departments WHERE tenant_id=$1 AND id=$2 AND archived
 UNION ALL SELECT d.id,d.parent_id,d.name FROM ecosystem.departments d JOIN branch b ON b.id=d.parent_id
 WHERE d.tenant_id=$1 AND NOT d.archived
 ), placements AS (
 SELECT a.department_id,a.id,p.employee_id,p.id AS period,a.position_id,a.state,j.archived
 FROM branch b JOIN ecosystem.work_assignments a ON a.department_id=b.id
 JOIN ecosystem.employment_periods p ON p.tenant_id=a.tenant_id AND p.id=a.period_id
 LEFT JOIN ecosystem.positions j ON j.tenant_id=a.tenant_id AND j.id=a.position_id
 WHERE a.tenant_id=$1 AND p.is_open AND a.state IN ('active','suspended')
 ), branch_assignments AS (
 SELECT * FROM placements
 UNION ALL
 SELECT l.department_id,NULL::uuid,l.employee_id,NULL::uuid,NULL::uuid,'legacy',false
 FROM branch b JOIN ecosystem.department_employee_assignments l ON l.department_id=b.id
 WHERE l.tenant_id=$1 AND NOT EXISTS (
 SELECT 1 FROM placements p WHERE p.department_id=l.department_id AND p.employee_id=l.employee_id)
 ) SELECT b.id::text,coalesce(b.parent_id::text,''),b.name,coalesce(a.id::text,''),coalesce(a.employee_id::text,''),
 coalesce(a.period::text,''),coalesce(a.position_id::text,''),coalesce(a.state,''),coalesce(a.archived,false)
 FROM branch b LEFT JOIN branch_assignments a ON a.department_id=b.id ORDER BY b.id,a.id,a.employee_id`, tenant, department)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[app.RestoreBranchRow])
}

func (r WorkspaceEmployees) LockRestoreMembers(ctx context.Context) error {
	_, err := r.DB.Q(ctx).Exec(ctx, "LOCK TABLE ecosystem.department_employee_assignments IN SHARE ROW EXCLUSIVE MODE")
	return err
}

func (r WorkspaceEmployees) SaveRestoredAssignments(ctx context.Context, tenant string, plan app.RestoredAssignments) error {
	q := r.DB.Q(ctx)
	for _, p := range plan.End {
		if plan.ClearMemberships {
			// Remove only the legacy projection of a verified open-period assignment.
			_, err := q.Exec(ctx, `DELETE FROM ecosystem.department_employee_assignments l
    USING ecosystem.work_assignments a, ecosystem.employment_periods p
    WHERE a.tenant_id=$1 AND a.id=$2 AND p.tenant_id=a.tenant_id AND p.id=a.period_id
    AND l.tenant_id=a.tenant_id AND l.employee_id=p.employee_id AND l.department_id=a.department_id`, tenant, p.ID)
			if err != nil {
				return err
			}
		}
		_, err := q.Exec(ctx, `UPDATE ecosystem.work_assignments SET state='ended',ended_at=now(),successor_id=nullif($3,'')::uuid
   WHERE tenant_id=$1 AND id=$2`, tenant, p.ID, p.Successor)
		if err != nil {
			return err
		}
	}
	for _, p := range plan.New {
		_, err := q.Exec(ctx, `INSERT INTO ecosystem.work_assignments(tenant_id,id,period_id,department_id,state) VALUES($1,$2,$3,$4,'active')`, tenant, p.ID, p.Period, p.Department)
		if err != nil {
			return err
		}
	}
	if len(plan.Resume) > 0 {
		_, err := q.Exec(ctx, `UPDATE ecosystem.work_assignments SET state='active',archive_operation_id=NULL WHERE tenant_id=$1 AND id=ANY($2::uuid[])`, tenant, plan.Resume)
		return err
	}
	return nil
}

func (r WorkspaceEmployees) StartEmployment(ctx context.Context, tenant, employee string) (string, error) {
	q := r.DB.Q(ctx)
	var period string
	err := q.QueryRow(ctx, `INSERT INTO ecosystem.employment_periods (tenant_id,id,employee_id)
		VALUES ($1,gen_random_uuid(),$2) ON CONFLICT (tenant_id,employee_id) WHERE is_open DO NOTHING
		RETURNING id::text`, tenant, employee).Scan(&period)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", platform.Fail(409, "employment_already_open", "Сотрудник уже работает в целевом предприятии.")
	}
	return period, err
}

// StartTransferredEmployment runs in the same target transaction as the operation record.
func (r WorkspaceEmployees) StartTransferredEmployment(ctx context.Context, tenant, employee, department string) (string, error) {
	period, err := r.StartEmployment(ctx, tenant, employee)
	if err != nil {
		return "", err
	}
	_, err = r.DB.Q(ctx).Exec(ctx, `INSERT INTO ecosystem.work_assignments(tenant_id,id,period_id,department_id,state)
		VALUES ($1,gen_random_uuid(),$2,$3,'active')`, tenant, period, department)
	return period, err
}

// Bind the transfer to the open source period before requesting work in B.
func (r WorkspaceEmployees) ReserveSourcePeriod(ctx context.Context, tenant, actor string, transfer app.Transfer) error {
	tag, err := r.DB.Q(ctx).Exec(ctx, `INSERT INTO ecosystem.employment_operations
		(tenant_id,id,kind,period_id,peer_enterprise_id,initiator,state)
		SELECT tenant_id,$2,'transfer',id,$4,$5,'pending' FROM ecosystem.employment_periods
		WHERE tenant_id=$1 AND employee_id=$3 AND is_open AND ($6::text='' OR id::text=$6) FOR UPDATE`,
		tenant, transfer.ID, transfer.SourceEmployee, transfer.TargetEnterprise, actor, transfer.SourcePeriod)
	if err == nil && transfer.SourcePeriod != "" && tag.RowsAffected() != 1 {
		return platform.Fail(409, "period_changed", "Период работы сотрудника изменился.")
	}
	return err
}

func (r WorkspaceEmployees) EndTransferredEmployment(ctx context.Context, tenant, initiator, executor string, transfer app.Transfer) (bool, error) {
	q := r.DB.Q(ctx)
	var period string
	err := q.QueryRow(ctx, `SELECT period_id::text FROM ecosystem.employment_operations
		WHERE tenant_id=$1 AND id=$2 AND kind='transfer' AND state='pending' AND peer_enterprise_id=$3 AND initiator=$4 FOR UPDATE`,
		tenant, transfer.ID, transfer.TargetEnterprise, initiator).Scan(&period)
	if errors.Is(err, pgx.ErrNoRows) {
		// A legacy transfer cannot close work begun after the transfer was requested.
		history, err := r.HasEmploymentHistory(ctx, tenant, transfer.SourceEmployee)
		if err == nil && history {
			return false, platform.Fail(409, "source_period_changed", "Исходный период перевода недоступен.")
		}
		return false, err
	}
	if err != nil {
		return false, err
	}
	tag, err := q.Exec(ctx, `UPDATE ecosystem.employment_periods SET is_open=false,ended_at=now()
		WHERE tenant_id=$1 AND employee_id=$2 AND id=$3 AND is_open`, tenant, transfer.SourceEmployee, period)
	if err != nil {
		return false, err
	}
	if tag.RowsAffected() != 1 {
		return false, platform.Fail(409, "source_period_changed", "Исходный период перевода уже завершён.")
	}
	if _, err = q.Exec(ctx, `UPDATE ecosystem.work_assignments SET state='ended',ended_at=now()
		WHERE tenant_id=$1 AND period_id=$2 AND state IN ('active','suspended')`, tenant, period); err != nil {
		return false, err
	}
	_, err = q.Exec(ctx, `UPDATE ecosystem.employment_operations SET state='completed',completed_by=$3,version=version+1,updated_at=now() WHERE tenant_id=$1 AND id=$2`, tenant, transfer.ID, executor)
	return true, err
}

// Stop only on positive evidence from the exact period reserved by this transfer.
func (r WorkspaceEmployees) StopSeparatelyClosedTransfer(ctx context.Context, tenant string, op AssignmentOperation) (bool, error) {
	t := op.Transfer
	tag, err := r.DB.Q(ctx).Exec(ctx, `UPDATE ecosystem.employment_operations e
		SET state='stopped',version=version+1,updated_at=now()
		FROM ecosystem.employment_periods p
		WHERE e.tenant_id=$1 AND e.id=$2 AND e.kind='transfer' AND e.state='pending'
		AND e.peer_enterprise_id=$3 AND e.initiator=$4 AND p.tenant_id=e.tenant_id
		AND p.id=e.period_id AND p.employee_id=$5 AND NOT p.is_open`,
		tenant, t.ID, t.TargetEnterprise, op.Actor, t.SourceEmployee)
	return tag.RowsAffected() == 1, err
}

// Hold the period lock through the source commit so a concurrent dismissal is ordered with it.
func (r WorkspaceEmployees) LockTransferTargetPeriod(ctx context.Context, tenant string, op AssignmentOperation) (bool, error) {
	var open bool
	err := r.DB.Q(ctx).QueryRow(ctx, `SELECT is_open FROM ecosystem.employment_periods
		WHERE tenant_id=$1 AND id=nullif($2,'')::uuid AND employee_id=$3 FOR SHARE`,
		tenant, op.TargetPeriod, op.Employee).Scan(&open)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, platform.Fail(409, "target_period_unknown", "Период работы в целевом предприятии требует сверки.")
	}
	return open, err
}

func (r WorkspaceEmployees) StopSourceEmploymentOperation(ctx context.Context, tenant, id string) error {
	_, err := r.DB.Q(ctx).Exec(ctx, `UPDATE ecosystem.employment_operations SET state='stopped',
		version=version+1,updated_at=now() WHERE tenant_id=$1 AND id=$2 AND kind='transfer' AND state='pending'`, tenant, id)
	return err
}

func (r WorkspaceEmployees) OpenPeriod(ctx context.Context, tenant, employee string) (string, error) {
	var period string
	err := r.DB.Q(ctx).QueryRow(ctx, `SELECT id::text FROM ecosystem.employment_periods WHERE tenant_id=$1 AND employee_id=$2 AND is_open`, tenant, employee).Scan(&period)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", nil
	}
	return period, err
}

func (r WorkspaceEmployees) AddPositionAssignment(ctx context.Context, tenant, period, position, department, id string) error {
	if department != "" {
		if _, err := r.ActiveDepartmentPath(ctx, tenant, department); err != nil {
			return err
		}
	}
	tag, err := r.DB.Q(ctx).Exec(ctx, `INSERT INTO ecosystem.work_assignments(tenant_id,id,period_id,position_id,department_id,state)
 SELECT $1::uuid,$4,$2,nullif($3,'')::uuid,nullif($5,'')::uuid,'active'
 WHERE $3='' OR EXISTS (SELECT FROM ecosystem.positions WHERE tenant_id=$1 AND id=nullif($3,'')::uuid AND NOT archived)`, tenant, period, position, id, department)
	if storage.Conflict(err) {
		return platform.Fail(409, "duplicate_assignment", "Такое назначение уже действует.")
	}
	if err != nil {
		return err
	}
	if tag.RowsAffected() != 1 {
		return platform.Fail(422, "invalid_position", "Выберите действующую должность предприятия.")
	}
	return nil
}

func (r WorkspaceEmployees) EndPeriodAssignment(ctx context.Context, tenant, period, id, successor string) (string, error) {
	var department string
	err := r.DB.Q(ctx).QueryRow(ctx, `UPDATE ecosystem.work_assignments SET state='ended',ended_at=now(),successor_id=nullif($4,'')::uuid
 WHERE tenant_id=$1 AND period_id=$2 AND id=$3 AND state='active'
 RETURNING CASE WHEN position_id IS NULL THEN department_id::text ELSE '' END`, tenant, period, id, successor).Scan(&department)
	if errors.Is(err, pgx.ErrNoRows) {
		err = platform.Fail(409, "assignment_changed", "Обновите список действующих назначений этого периода.")
	}
	return department, err
}

func (r WorkspaceEmployees) AssignmentPlacement(ctx context.Context, tenant, employee, period, id string) (app.EmploymentPlacement, error) {
	var p app.EmploymentPlacement
	err := r.DB.Q(ctx).QueryRow(ctx, `SELECT coalesce(w.department_id::text,''),coalesce(w.position_id::text,'') FROM ecosystem.work_assignments w
 JOIN ecosystem.employment_periods e ON e.tenant_id=w.tenant_id AND e.id=w.period_id
 WHERE w.tenant_id=$1 AND e.employee_id=$2 AND e.id=$3 AND w.id=$4`, tenant, employee, period, id).Scan(&p.Department, &p.Position)
	if errors.Is(err, pgx.ErrNoRows) {
		err = platform.Fail(409, "assignment_changed", "Обновите список назначений этого периода.")
	}
	return p, err
}

// PolicyAssignments identifies the assignments affected by editing this catalog entry.
func (r WorkspaceEmployees) PolicyAssignments(ctx context.Context, tenant, kind, id string) (string, error) {
	var exists bool
	var assignments string
	query := `SELECT EXISTS(SELECT FROM ecosystem.positions WHERE tenant_id=$1 AND id=$2 AND NOT archived),coalesce(string_agg(w.id::text,',' ORDER BY w.id),'') FROM ecosystem.work_assignments w WHERE w.tenant_id=$1 AND w.position_id=$2 AND w.state<>'ended'`
	if kind == "department" {
		if _, err := r.ActiveDepartmentPath(ctx, tenant, id); err != nil {
			return "", err
		}
		query = `SELECT true,coalesce(string_agg(w.id::text,',' ORDER BY w.id),'') FROM ecosystem.work_assignments w WHERE w.tenant_id=$1 AND w.department_id=$2 AND w.state<>'ended'`
	}
	err := r.DB.Q(ctx).QueryRow(ctx, query, tenant, id).Scan(&exists, &assignments)
	if err == nil && !exists {
		return "", platform.Fail(404, "position_not_found", "Должность не найдена.")
	}
	return assignments, err
}

func (r WorkspaceEmployees) RehirePeriod(ctx context.Context, tenant, employee, previous, period string) (bool, error) {
	rows, err := r.DB.Q(ctx).Query(ctx, `SELECT id::text,is_open FROM ecosystem.employment_periods WHERE tenant_id=$1 AND employee_id=$2 ORDER BY is_open DESC,ended_at DESC NULLS LAST,id DESC LIMIT 2`, tenant, employee)
	if err != nil {
		return false, err
	}
	type state struct {
		ID   string
		Open bool
	}
	periods, err := pgx.CollectRows(rows, pgx.RowToStructByPos[state])
	if err != nil {
		return false, err
	}
	if len(periods) == 2 && periods[0].Open && periods[0].ID == period && periods[1].ID == previous {
		return true, nil
	}
	if len(periods) == 0 || periods[0].Open || periods[0].ID != previous {
		return false, platform.Fail(409, "period_changed", "Период работы сотрудника изменился.")
	}
	_, err = r.DB.Q(ctx).Exec(ctx, "INSERT INTO ecosystem.employment_periods(tenant_id,id,employee_id) VALUES($1,$2,$3)", tenant, period, employee)
	return false, err
}

func (r WorkspaceEmployees) AddRehireDepartment(ctx context.Context, tenant, period, department string) error {
	if _, err := r.ActiveDepartmentPath(ctx, tenant, department); err != nil {
		return err
	}
	_, err := r.DB.Q(ctx).Exec(ctx, "INSERT INTO ecosystem.work_assignments(tenant_id,id,period_id,department_id,state) VALUES($1,gen_random_uuid(),$2,$3,'active')", tenant, period, department)
	if storage.Conflict(err) {
		return platform.Fail(409, "duplicate_assignment", "Такое назначение уже действует.")
	}
	return err
}

func (r WorkspaceEmployees) SetDepartmentAssignment(ctx context.Context, tenant, period, department string, add bool) error {
	q := r.DB.Q(ctx)
	if add {
		_, err := q.Exec(ctx, `INSERT INTO ecosystem.work_assignments(tenant_id,id,period_id,department_id,state)
 VALUES ($1,gen_random_uuid(),$2,$3,'active')
 ON CONFLICT (tenant_id,period_id,department_id,position_id) WHERE state='active' DO NOTHING`, tenant, period, department)
		return err
	}
	_, err := q.Exec(ctx, `UPDATE ecosystem.work_assignments SET state='ended',ended_at=now()
 WHERE tenant_id=$1 AND period_id=$2 AND department_id=$3 AND position_id IS NULL AND state='active'`, tenant, period, department)
	return err
}

// The caller holds the catalog and employment locks. Independently archived
// branches retain their own suspension and never join this operation.
func (r WorkspaceEmployees) SuspendDepartmentAssignments(ctx context.Context, tenant, department string) error {
	_, err := r.DB.Q(ctx).Exec(ctx, `WITH RECURSIVE branch(id) AS (
 SELECT id FROM ecosystem.departments WHERE tenant_id=$1 AND id=$2 AND NOT archived
 UNION ALL SELECT d.id FROM ecosystem.departments d JOIN branch b ON b.id=d.parent_id
 WHERE d.tenant_id=$1 AND NOT d.archived
 ) UPDATE ecosystem.work_assignments SET state='suspended', archive_operation_id=$3
 WHERE tenant_id=$1 AND state='active' AND department_id IN (SELECT id FROM branch)`, tenant, department, platform.UUID())
	return err
}
