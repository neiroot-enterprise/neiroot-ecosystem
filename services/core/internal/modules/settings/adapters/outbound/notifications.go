package outbound

import (
	"context"
	"github.com/jackc/pgx/v5"
	app "neiroot/services/core/internal/modules/ecosystem/application"
	"neiroot/services/core/internal/modules/settings/domain"
)

// Coalesce overlapping restrictions so lifting a single hold cannot signal
// that access has resumed while another hold is still in effect.
func (r WorkspaceRepository) NotificationHolds(ctx context.Context, tenant, own string, others bool) ([]app.NotificationHold, error) {
	rows, err := r.DB.Q(ctx).Query(ctx, `WITH edges AS (
 SELECT w.period_id,w.operation_id,w.suspended_at,w.released_at,
 max(coalesce(w.released_at,'infinity')) OVER (PARTITION BY w.period_id ORDER BY w.suspended_at,w.operation_id ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) prev
 FROM settings.work_restrictions w JOIN settings.period_roles p USING(tenant_id,period_id)
 WHERE w.tenant_id=$1 AND ($3 OR p.employee_id::text=$2)
 ), spans AS (
 SELECT *,sum(CASE WHEN prev IS NULL OR prev<suspended_at THEN 1 ELSE 0 END)
 OVER (PARTITION BY period_id ORDER BY suspended_at,operation_id) grp FROM edges)
 SELECT period_id::text,(array_agg(operation_id ORDER BY suspended_at,operation_id))[1]::text,min(suspended_at),
 CASE WHEN bool_and(released_at IS NOT NULL) THEN max(released_at) END
 FROM spans GROUP BY period_id,grp`, tenant, own, others)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[app.NotificationHold])
}

// Resolve all dismissal targets in one query, using both the membership and
// the exact employment period just as the decision endpoint does.
func (r WorkspaceRepository) NotificationTargets(ctx context.Context, tenant string) (map[string]domain.DismissalTarget, error) {
	rows, err := r.DB.Q(ctx).Query(ctx, `SELECT p.period_id::text,coalesce(m.subject,''),m.role,p.role
 FROM settings.period_roles p JOIN settings.memberships m USING(tenant_id,employee_id) WHERE p.tenant_id=$1`, tenant)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := map[string]domain.DismissalTarget{}
	for rows.Next() {
		var period string
		var t domain.DismissalTarget
		if err := rows.Scan(&period, &t.Subject, &t.Role, &t.PeriodRole); err != nil {
			return nil, err
		}
		result[period] = t
	}
	return result, rows.Err()
}
