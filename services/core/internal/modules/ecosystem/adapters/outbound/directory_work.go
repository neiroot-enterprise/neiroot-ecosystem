package outbound

import (
	"context"
	"github.com/google/uuid"
	"neiroot/internal/contracts"
)

type DirectoryWork struct {
	Open, Closed     bool
	Period           *contracts.WorkPeriod
	Current, History []contracts.WorkAssignment
}

func (r WorkspaceEmployees) DirectoryWork(ctx context.Context, tenant string, historical bool) (map[string]*DirectoryWork, error) {
	rows, err := r.DB.Q(ctx).Query(ctx, `SELECT p.employee_id::text,p.is_open,p.id,p.started_at,p.ended_at,w.id,w.state,d.id,d.name,d.archived,j.id,j.name,j.archived
 FROM ecosystem.employment_periods p LEFT JOIN ecosystem.work_assignments w ON w.tenant_id=p.tenant_id AND w.period_id=p.id
 AND ($2 OR (p.is_open AND w.state='active'))
 LEFT JOIN ecosystem.departments d ON d.tenant_id=w.tenant_id AND d.id=w.department_id
 LEFT JOIN ecosystem.positions j ON j.tenant_id=w.tenant_id AND j.id=w.position_id
 WHERE p.tenant_id=$1 ORDER BY p.employee_id,p.is_open DESC,p.ended_at DESC NULLS LAST,p.id DESC,w.id`, tenant, historical)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := map[string]*DirectoryWork{}
	enterprise := uuid.MustParse(tenant)
	for rows.Next() {
		var employee string
		var open bool
		var dates contracts.WorkDates
		var w contracts.WorkAssignment
		var id, dep, pos *uuid.UUID
		var state, dn, pn *string
		var da, pa *bool
		if err := rows.Scan(&employee, &open, &w.PeriodId, &dates.StartedAt, &dates.EndedAt, &id, &state, &dep, &dn, &da, &pos, &pn, &pa); err != nil {
			return nil, err
		}
		work := result[employee]
		if work == nil {
			work = &DirectoryWork{}
			result[employee] = work
		}
		work.Open = work.Open || open
		if open {
			work.Period = &contracts.WorkPeriod{Id: w.PeriodId, State: "open"}
		} else if work.Period == nil {
			// Same order as RehirePeriod, including legacy periods without a start date.
			work.Period = &contracts.WorkPeriod{Id: w.PeriodId, State: "closed", Dates: &dates}
		}
		work.Closed = work.Closed || !open
		if id == nil {
			continue
		}
		w.Id = *id
		w.State = contracts.WorkAssignmentState(*state)
		if dep != nil {
			w.Department = &contracts.WorkOption{EnterpriseId: enterprise, Id: *dep, Name: *dn, Archived: da}
		}
		if pos != nil {
			w.Position = &contracts.WorkOption{EnterpriseId: enterprise, Id: *pos, Name: *pn, Archived: pa}
		}
		if open && *state == "active" {
			work.Current = append(work.Current, w)
		}
		if historical {
			work.History = append(work.History, w)
		}
	}
	return result, rows.Err()
}

func (r WorkspaceEmployees) DirectoryOptions(ctx context.Context, tenant string, history bool) (contracts.WorkFilterOptions, error) {
	var result contracts.WorkFilterOptions
	rows, err := r.DB.Q(ctx).Query(ctx, `WITH RECURSIVE tree AS (
 SELECT id,name,archived FROM ecosystem.departments WHERE tenant_id=$1 AND parent_id IS NULL
 UNION ALL SELECT d.id,d.name,d.archived OR p.archived FROM ecosystem.departments d JOIN tree p ON d.parent_id=p.id WHERE d.tenant_id=$1)
 SELECT true,id,name,archived FROM tree WHERE $2 OR NOT archived
 UNION SELECT false,id,name,archived FROM ecosystem.positions WHERE tenant_id=$1 AND ($2 OR NOT archived)
 UNION SELECT department_id IS NOT NULL,coalesce(department_id,position_id),name,true FROM ecosystem.work_name_history WHERE tenant_id=$1 AND $2 AND ended_at IS NOT NULL
 ORDER BY 3,2`, tenant, history)
	if err != nil {
		return result, err
	}
	defer rows.Close()
	for rows.Next() {
		var dep bool
		opt := contracts.WorkOption{EnterpriseId: uuid.MustParse(tenant)}
		if err := rows.Scan(&dep, &opt.Id, &opt.Name, &opt.Archived); err != nil {
			return result, err
		}
		if dep {
			result.Departments = append(result.Departments, opt)
		} else {
			result.Positions = append(result.Positions, opt)
		}
	}
	return result, rows.Err()
}
