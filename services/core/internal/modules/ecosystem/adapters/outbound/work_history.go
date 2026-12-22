package outbound

import (
	"context"
	"github.com/google/uuid"
	"neiroot/internal/contracts"
)

// WorkHistory reads periods and placements together. A branch is resolved against
// today's hierarchy, including archived descendants, never against a saved name.
func (r WorkspaceEmployees) WorkHistory(ctx context.Context, tenant, employee string, full bool, branches []string) ([]contracts.WorkHistory, error) {
	rows, err := r.DB.Q(ctx).Query(ctx, `WITH RECURSIVE visible AS (
 SELECT id FROM ecosystem.departments WHERE tenant_id=$1 AND id=ANY($4::uuid[])
 UNION SELECT d.id FROM ecosystem.departments d JOIN visible v ON d.parent_id=v.id WHERE d.tenant_id=$1
 )
 SELECT p.id,p.is_open,p.started_at,p.ended_at,w.id,w.state,w.started_at,w.ended_at,
 CASE WHEN $3 THEN w.successor_id END,d.id,d.name,d.archived,j.id,j.name,j.archived,
 coalesce((WITH names AS (
   SELECT * FROM ecosystem.work_name_history n WHERE n.tenant_id=$1
   AND (n.department_id=d.id OR n.position_id=j.id)
   AND (n.ended_at IS NULL OR n.ended_at>w.started_at)
   AND (w.ended_at IS NULL OR n.started_at<w.ended_at)
 ), boundaries AS (
   SELECT w.started_at AS at_time
   UNION SELECT started_at FROM names WHERE started_at>w.started_at
   UNION SELECT ended_at FROM names WHERE ended_at>w.started_at AND (w.ended_at IS NULL OR ended_at<w.ended_at)
 ), intervals AS (
   SELECT at_time,lead(at_time,1,w.ended_at) OVER (ORDER BY at_time) AS until_time FROM boundaries
 )
 SELECT jsonb_agg(jsonb_build_object('assignmentId',w.id,'startedAt',i.at_time,'endedAt',i.until_time,
 'departmentName',dn.name,'positionName',pn.name) ORDER BY i.at_time)
 FROM intervals i
 LEFT JOIN names dn ON dn.department_id=d.id AND dn.started_at<=i.at_time AND (dn.ended_at IS NULL OR dn.ended_at>i.at_time)
 LEFT JOIN names pn ON pn.position_id=j.id AND pn.started_at<=i.at_time AND (pn.ended_at IS NULL OR pn.ended_at>i.at_time)
 WHERE w.id IS NOT NULL), '[]'),
 CASE WHEN $3 AND (w.id IS NULL OR row_number() OVER (PARTITION BY p.id ORDER BY w.started_at,w.id)=1) THEN
 (SELECT jsonb_agg(jsonb_build_object('kind',op.kind,'occurredAt',op.updated_at,'initiator',op.initiator,
 'completedBy',op.completed_by,'operationId',op.id) ORDER BY op.updated_at,op.id)
 FROM ecosystem.employment_operations op WHERE op.tenant_id=p.tenant_id AND op.period_id=p.id
 AND op.state='completed' AND op.kind IN ('transfer','dismissal')) END
 FROM ecosystem.employment_periods p
 LEFT JOIN ecosystem.work_assignments w ON w.tenant_id=p.tenant_id AND w.period_id=p.id
 LEFT JOIN ecosystem.departments d ON d.tenant_id=w.tenant_id AND d.id=w.department_id
 LEFT JOIN ecosystem.positions j ON j.tenant_id=w.tenant_id AND j.id=w.position_id
 WHERE p.tenant_id=$1 AND p.employee_id=$2 AND ($3 OR
 (d.id IN (SELECT id FROM visible) AND EXISTS(SELECT FROM ecosystem.employment_periods active
 WHERE active.tenant_id=$1 AND active.employee_id=$2 AND active.is_open)))
 ORDER BY p.started_at DESC NULLS LAST,p.id,w.started_at,w.id`, tenant, employee, full, branches)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var result []contracts.WorkHistory
	enterprise := uuid.MustParse(tenant)
	for rows.Next() {
		var p contracts.WorkPeriod
		var open bool
		var dates, wd contracts.WorkDates
		var id, dep, pos *uuid.UUID
		var state, dn, pn *string
		var da, pa *bool
		var w contracts.WorkAssignment
		var names []contracts.WorkNameInterval
		var entry contracts.WorkHistory
		if err := rows.Scan(&p.Id, &open, &dates.StartedAt, &dates.EndedAt, &id, &state, &wd.StartedAt, &wd.EndedAt, &w.SuccessorId, &dep, &dn, &da, &pos, &pn, &pa, &names, &entry.Events); err != nil {
			return nil, err
		}
		if len(result) == 0 || result[len(result)-1].Period.Id != p.Id {
			p.State = "closed"
			if open {
				p.State = "open"
			}
			if full {
				p.Dates = &dates
			}
			entry.EnterpriseId = enterprise
			entry.Period = p
			entry.Assignments = []contracts.WorkAssignment{}
			entry.Names = []contracts.WorkNameInterval{}
			result = append(result, entry)
		}
		if id == nil {
			continue
		}
		w.Id = *id
		w.PeriodId = p.Id
		w.State = contracts.WorkAssignmentState(*state)
		w.Dates = &wd
		if dep != nil {
			w.Department = &contracts.WorkOption{EnterpriseId: enterprise, Id: *dep, Name: *dn, Archived: da}
		}
		if pos != nil {
			w.Position = &contracts.WorkOption{EnterpriseId: enterprise, Id: *pos, Name: *pn, Archived: pa}
		}
		h := &result[len(result)-1]
		h.Assignments = append(h.Assignments, w)
		h.Names = append(h.Names, names...)
	}
	return result, rows.Err()
}

// Keep confirmed names only. Reordering or restoring an unchanged entry must
// not split its interval. The caller holds the workspace catalog lock.
func (r *Repository) recordWorkName(ctx context.Context, tenant, id, name string, department bool) error {
	column := "position_id"
	if department {
		column = "department_id"
	}
	db := r.DB.Q(ctx)
	_, err := db.Exec(ctx, `UPDATE ecosystem.work_name_history SET ended_at=statement_timestamp()
 WHERE tenant_id=$1 AND `+column+`=$2 AND ended_at IS NULL AND name<>$3`, tenant, id, name)
	if err != nil {
		return err
	}
	_, err = db.Exec(ctx, `INSERT INTO ecosystem.work_name_history(tenant_id,id,`+column+`,name,started_at)
 SELECT $1,gen_random_uuid(),$2,$3,coalesce(max(ended_at),statement_timestamp())
 FROM ecosystem.work_name_history WHERE tenant_id=$1 AND `+column+`=$2
 HAVING count(*) FILTER(WHERE ended_at IS NULL)=0`, tenant, id, name)
	return err
}

// BranchHistoryEmployees mirrors WorkHistory's visibility predicate for the
// directory without reading each employee's periods and names individually.
func (r WorkspaceEmployees) BranchHistoryEmployees(ctx context.Context, tenant string, roots []string) (map[string]bool, error) {
	rows, err := r.DB.Q(ctx).Query(ctx, `WITH RECURSIVE visible AS (
 SELECT id FROM ecosystem.departments WHERE tenant_id=$1 AND id=ANY($2::uuid[])
 UNION SELECT d.id FROM ecosystem.departments d JOIN visible v ON d.parent_id=v.id WHERE d.tenant_id=$1
 )
 SELECT DISTINCT p.employee_id FROM ecosystem.employment_periods p
 JOIN ecosystem.work_assignments w ON w.tenant_id=p.tenant_id AND w.period_id=p.id
 WHERE p.tenant_id=$1 AND w.department_id IN (SELECT id FROM visible)
 AND EXISTS(SELECT FROM ecosystem.employment_periods active
 WHERE active.tenant_id=$1 AND active.employee_id=p.employee_id AND active.is_open)`, tenant, roots)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := map[string]bool{}
	for rows.Next() {
		var id uuid.UUID
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		result[id.String()] = true
	}
	return result, rows.Err()
}
