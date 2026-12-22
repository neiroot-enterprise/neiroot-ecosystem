package outbound

import (
	"context"
	"github.com/jackc/pgx/v5"
	app "neiroot/services/core/internal/modules/ecosystem/application"
)

func (s EmployeeWorkspaces) FormerNotificationSources(ctx context.Context, personal string) ([]string, error) {
	var ids []string
	err := s.Registry.Within(ctx, personal, func(ctx context.Context) error {
		rows, err := s.Registry.Q(ctx).Query(ctx, "SELECT enterprise_id::text FROM ecosystem.former_notification_sources WHERE ecosystem_id=$1", personal)
		if err != nil {
			return err
		}
		ids, err = pgx.CollectRows(rows, pgx.RowTo[string])
		return err
	})
	return ids, err
}

func (s EmployeeWorkspaces) NotificationReads(ctx context.Context, personal string, visible, mark []string) (map[string]bool, error) {
	read := map[string]bool{}
	err := s.Registry.Within(ctx, personal, func(ctx context.Context) error {
		q := s.Registry.Q(ctx)
		if len(mark) > 0 {
			if _, err := q.Exec(ctx, `INSERT INTO ecosystem.notification_reads(ecosystem_id,event_id)
 SELECT $1,id FROM unnest($2::text[]) id WHERE id=ANY($3::text[]) ON CONFLICT DO NOTHING`, personal, mark, visible); err != nil {
				return err
			}
		}
		rows, err := q.Query(ctx, `SELECT event_id FROM ecosystem.notification_reads WHERE ecosystem_id=$1 AND event_id=ANY($2::text[])`, personal, visible)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var id string
			if err := rows.Scan(&id); err != nil {
				return err
			}
			read[id] = true
		}
		return rows.Err()
	})
	return read, err
}

func (r WorkspaceEmployees) NotificationPeriods(ctx context.Context, tenant, own string, others bool) ([]app.NotificationPeriod, error) {
	rows, err := r.DB.Q(ctx).Query(ctx, `SELECT p.employee_id::text,coalesce(e.full_name,''),p.id::text,p.ended_at,
 CASE WHEN p.started_at IS NOT NULL AND EXISTS (SELECT 1 FROM ecosystem.employment_periods prev
 WHERE prev.tenant_id=p.tenant_id AND prev.employee_id=p.employee_id AND prev.ended_at<=p.started_at AND prev.id<>p.id)
 THEN p.started_at END
 FROM ecosystem.employment_periods p JOIN ecosystem.employees e ON e.tenant_id=p.tenant_id AND e.id=p.employee_id
 WHERE p.tenant_id=$1 AND ($3 OR p.employee_id::text=$2)`, tenant, own, others)
	if err != nil {
		return nil, err
	}
	periods, err := pgx.CollectRows(rows, pgx.RowToStructByPos[app.NotificationPeriod])
	return periods, err
}

func (r WorkspaceEmployees) NotificationDecisions(ctx context.Context, tenant string) ([]app.NotificationDecision, error) {
	rows, err := r.DB.Q(ctx).Query(ctx, `SELECT id::text,period_id::text,state,updated_at FROM ecosystem.employment_operations
 WHERE tenant_id=$1 AND kind='dismissal' AND state IN ('awaiting_decision','completed','cancelled') AND period_id IS NOT NULL`, tenant)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[app.NotificationDecision])
}
