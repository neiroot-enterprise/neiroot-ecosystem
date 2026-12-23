package outbound

import (
	"context"
	"errors"
	"github.com/jackc/pgx/v5"
	"neiroot/internal/platform"
	app "neiroot/services/core/internal/modules/ecosystem/application"
)

// Hold the registry row until the workspace result is durable. The callback
// uses its own DB transaction, never the registry transaction's context.
func (s EmployeeWorkspaces) RestoreRegistry(ctx context.Context, tenant, issuer, subject string, name *string, apply func(app.RestoreRegistryEntry) error) error {
	tx, err := s.Registry.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	personal, err := personalCatalogID(ctx, tx, issuer, subject)
	if err != nil {
		return err
	}
	var archived bool
	var epoch, current string
	err = tx.QueryRow(ctx, `SELECT archived,xmin::text,name FROM ecosystem.enterprise_registry WHERE id=$1 AND ecosystem_id=$2 AND node_id=$3 FOR UPDATE`, tenant, personal, s.Node).Scan(&archived, &epoch, &current)
	if errors.Is(err, pgx.ErrNoRows) {
		return platform.Fail(403, "forbidden", "Восстановить предприятие может только владелец.")
	}
	if err != nil {
		return err
	}
	if name != nil {
		current = *name
	}
	var taken bool
	if err = tx.QueryRow(ctx, takenNameSQL, personal, current).Scan(&taken); err != nil {
		return err
	}
	// The unique index arbitrates concurrent claims. The registry update is
	// invisible until the workspace commit succeeds and rolls back on error.
	activate := func() error {
		_, err := tx.Exec(ctx, `UPDATE ecosystem.enterprise_registry SET archived=false,name=$3 WHERE id=$1 AND ecosystem_id=$2`, tenant, personal, current)
		if enterpriseNameConflict(err) {
			return nameConflictError()
		}
		return err
	}
	if err = apply(app.RestoreRegistryEntry{Archived: archived, Epoch: epoch, NameTaken: taken, Activate: activate}); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func (r WorkspaceEmployees) EnterpriseRestoreFacts(ctx context.Context, t string) (string, []string, error) {
	var facts string
	var periods []string
	err := r.DB.Q(ctx).QueryRow(ctx, `SELECT jsonb_build_array(
 (SELECT jsonb_agg(to_jsonb(w) ORDER BY id) FROM ecosystem.work_assignments w WHERE tenant_id=$1 AND state<>'ended'),
 (SELECT jsonb_agg(to_jsonb(d) ORDER BY employee_id,department_id) FROM ecosystem.department_employee_assignments d WHERE tenant_id=$1))::text,
 ARRAY(SELECT id::text FROM ecosystem.employment_periods WHERE tenant_id=$1 AND is_open ORDER BY id)`, t).Scan(&facts, &periods)
	return facts, periods, err
}

func (r WorkspaceEmployees) EndEnterpriseAssignments(ctx context.Context, t string) error {
	q := r.DB.Q(ctx)
	if _, err := q.Exec(ctx, `UPDATE ecosystem.work_assignments SET state='ended',ended_at=now() WHERE tenant_id=$1 AND state<>'ended'`, t); err != nil {
		return err
	}
	_, err := q.Exec(ctx, `DELETE FROM ecosystem.department_employee_assignments WHERE tenant_id=$1`, t)
	return err
}
