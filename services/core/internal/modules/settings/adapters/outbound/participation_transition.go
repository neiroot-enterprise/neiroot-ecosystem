package outbound

import (
	"context"
	"errors"
	"github.com/jackc/pgx/v5"
	app "neiroot/services/core/internal/modules/ecosystem/application"
)

func (r WorkspaceRepository) TransitionMembers(ctx context.Context, t string) ([]app.ParticipationMember, error) {
	q := r.DB.Q(ctx)
	_, err := q.Exec(ctx, `LOCK TABLE settings.memberships,settings.period_roles,settings.work_permissions,
 settings.work_restrictions,settings.participation_outbox IN SHARE ROW EXCLUSIVE MODE NOWAIT`)
	if err != nil {
		return nil, err
	}
	// Do not drain a stale queue entry that could overwrite an already correct registry row.
	var stale bool
	err = q.QueryRow(ctx, `SELECT EXISTS(SELECT FROM settings.participation_outbox o
 JOIN settings.memberships m USING(tenant_id,employee_id) WHERE o.tenant_id=$1 AND
 (o.issuer,o.subject,o.role,o.access_revoked) IS DISTINCT FROM
 (m.issuer,m.subject,m.role,m.access_revoked))`, t).Scan(&stale)
	if err != nil {
		return nil, err
	}
	if stale {
		return nil, errors.New("queued participation conflicts with membership")
	}
	rows, err := q.Query(ctx, `SELECT employee_id::text,issuer,subject,role,access_revoked FROM settings.memberships
 WHERE tenant_id=$1 AND subject IS NOT NULL ORDER BY employee_id`, t)
	if err != nil {
		return nil, err
	}
	members, err := pgx.CollectRows(rows, pgx.RowToStructByPos[app.ParticipationMember])
	if err != nil {
		return nil, err
	}
	for _, m := range members {
		if m.Issuer != r.Issuer {
			return nil, errors.New("unexpected membership issuer")
		}
	}
	return members, nil
}

func (r WorkspaceRepository) CheckTransitionRole(ctx context.Context, t, e, p, role string) error {
	var ok bool
	err := r.DB.Q(ctx).QueryRow(ctx, `SELECT EXISTS(SELECT FROM settings.period_roles WHERE tenant_id=$1 AND employee_id=$2 AND period_id=$3 AND role=$4)`, t, e, p, role).Scan(&ok)
	if err != nil {
		return err
	}
	if !ok {
		return errors.New("open period role missing or inconsistent")
	}
	return nil
}

func (r WorkspaceRepository) CheckLegacyPermissions(ctx context.Context, t string, deps []string) error {
	if len(deps) == 0 {
		return nil
	}
	var grants bool
	err := r.DB.Q(ctx).QueryRow(ctx, `SELECT EXISTS(SELECT FROM settings.work_permissions WHERE tenant_id=$1 AND object_kind='department' AND object_id=ANY($2::uuid[])
 AND (hire OR assign_enterprise OR assign_branch OR dismiss OR edit_departments OR move_departments))`, t, deps).Scan(&grants)
	if err != nil {
		return err
	}
	if grants {
		return errors.New("review legacy department permissions before import")
	}
	return nil
}

func (r WorkspaceRepository) QueueParticipation(ctx context.Context, t, e string) error {
	return r.enqueueParticipation(ctx, t, e)
}
