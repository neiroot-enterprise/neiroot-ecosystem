package outbound

import (
	"context"
	"errors"
	"github.com/jackc/pgx/v5"
	"neiroot/internal/platform/storage"
	app "neiroot/services/core/internal/modules/ecosystem/application"
)

func (r WorkspaceEmployees) LockTransition(ctx context.Context) error {
	_, err := r.DB.Q(ctx).Exec(ctx, `LOCK TABLE ecosystem.employees, ecosystem.departments,
 ecosystem.enterprise_employee_assignments, ecosystem.department_employee_assignments,
 ecosystem.assignment_operations, ecosystem.employment_periods, ecosystem.work_assignments
 IN SHARE ROW EXCLUSIVE MODE NOWAIT`)
	return err
}

func (r WorkspaceEmployees) TransitionFacts(ctx context.Context, t string, m app.ParticipationMember) (app.ParticipationFacts, error) {
	var f app.ParticipationFacts
	err := r.DB.Q(ctx).QueryRow(ctx, `SELECT e.access_state='active',
 EXISTS(SELECT FROM ecosystem.enterprise_employee_assignments WHERE tenant_id=$1 AND employee_id=e.id),
 EXISTS(SELECT FROM ecosystem.employment_periods WHERE tenant_id=$1 AND employee_id=e.id),
 o.issuer=$3 AND o.subject=$4,
 EXISTS(SELECT FROM ecosystem.assignment_operations a WHERE tenant_id=$1 AND request->>'SourceEmployee'=e.id::text
 AND request->>'KeepSource'='false' AND state NOT IN ('completed','stopped')
 AND NOT EXISTS(SELECT FROM ecosystem.employment_operations z WHERE z.tenant_id=$1 AND z.id=a.operation_id AND z.kind='transfer')),
 coalesce((SELECT id::text FROM ecosystem.employment_periods WHERE tenant_id=$1 AND employee_id=e.id AND is_open),''),
 ARRAY(SELECT department_id::text FROM ecosystem.department_employee_assignments WHERE tenant_id=$1 AND employee_id=e.id ORDER BY department_id)
 FROM ecosystem.employees e JOIN ecosystem.ownership o ON o.enterprise_id=e.tenant_id
 WHERE e.tenant_id=$1 AND e.id=$2`, t, m.Employee, m.Issuer, m.Subject).Scan(&f.Active, &f.Direct, &f.History, &f.Owner, &f.UnboundTransfer, &f.Period, &f.Departments)
	if err == nil && m.Subject == "" {
		err = r.DB.Q(ctx).QueryRow(ctx, `SELECT e.access_state='pending',e.email,
   EXISTS(SELECT FROM ecosystem.assignment_operations a WHERE a.tenant_id=e.tenant_id
   AND a.target_employee_id=e.id AND a.operation_id::text=e.idempotency_key
   AND a.request->>'TargetEnterprise'=e.tenant_id::text AND a.request->>'KeepSource'='false'
   AND a.state='awaiting_invitation' AND a.target_period_id IS NULL)
   FROM ecosystem.employees e WHERE e.tenant_id=$1 AND e.id=$2`, t, m.Employee).Scan(&f.Pending, &f.Email, &f.TransferTarget)
	}
	if err == nil && !f.History && !m.Revoked {
		for _, d := range f.Departments {
			if _, err = r.ActiveDepartmentPath(ctx, t, d); err != nil {
				return f, err
			}
		}
	}
	return f, err
}

func (r WorkspaceEmployees) ImportEmployment(ctx context.Context, t, e string, deps []string) (string, error) {
	var period string
	q := r.DB.Q(ctx)
	err := q.QueryRow(ctx, `INSERT INTO ecosystem.employment_periods(tenant_id,id,employee_id,started_at)
 VALUES($1,gen_random_uuid(),$2,NULL) RETURNING id::text`, t, e).Scan(&period)
	if err != nil {
		return "", err
	}
	_, err = q.Exec(ctx, `INSERT INTO ecosystem.work_assignments(tenant_id,id,period_id,department_id,state,started_at)
 SELECT $1,gen_random_uuid(),$2,d,'active',NULL FROM unnest($3::uuid[]) d`, t, period, deps)
	return period, err
}

func (s EmployeeWorkspaces) PublishedRole(ctx context.Context, t, issuer, subject string) (string, error) {
	var id, role string
	err := s.Registry.Pool.QueryRow(ctx, "SELECT id::text FROM ecosystem.personal_ecosystems WHERE issuer=$1 AND subject=$2", issuer, subject).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", nil
	}
	if err != nil {
		return "", err
	}
	err = s.Registry.Within(storage.SeparateTransaction(ctx), id, func(ctx context.Context) error {
		return s.Registry.Q(ctx).QueryRow(ctx, `SELECT coalesce((SELECT role FROM ecosystem.enterprise_participations WHERE ecosystem_id=$1 AND enterprise_id=$2),'')`, id, t).Scan(&role)
	})
	return role, err
}
