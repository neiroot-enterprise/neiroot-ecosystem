package outbound

import (
	"context"
	"errors"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	eco "neiroot/services/core/internal/modules/ecosystem/application"
	"neiroot/services/core/internal/modules/settings/domain"
)

// PeriodAccess loads the Settings-owned role, restrictions and permissions.
func (r WorkspaceRepository) PeriodAccess(ctx context.Context, tenant, employee string, facts eco.EmploymentFacts, access domain.AssignmentAccess) (domain.AssignmentAccess, error) {
	err := r.DB.Q(ctx).QueryRow(ctx, `SELECT role,EXISTS(SELECT 1 FROM settings.work_restrictions WHERE tenant_id=$1 AND period_id=$2 AND released_at IS NULL)
 FROM settings.period_roles WHERE tenant_id=$1 AND period_id=$2 AND employee_id=$3`, tenant, facts.Period, employee).Scan(&access.Role, &access.Suspended)
	if errors.Is(err, pgx.ErrNoRows) {
		return access, nil
	}
	if err != nil {
		return access, err
	}
	access.PeriodOpen = true
	if access.Suspended || len(facts.Placements) == 0 {
		return access, nil
	}
	access.Bases, err = r.PlacementBases(ctx, tenant, facts.Placements)
	return access, err
}

func (r WorkspaceRepository) PlacementBases(ctx context.Context, tenant string, placements []eco.EmploymentPlacement) ([]domain.AssignmentBasis, error) {
	var bases []domain.AssignmentBasis
	var departments, positions []string
	for _, p := range placements {
		if p.Department != "" {
			departments = append(departments, p.Department)
		}
		if p.Position != "" {
			positions = append(positions, p.Position)
		}
	}
	rows, err := r.DB.Q(ctx).Query(ctx, `SELECT object_kind,object_id::text,assign_enterprise,assign_branch,edit_departments,move_departments,hire,dismiss FROM settings.work_permissions WHERE tenant_id=$1 AND ((object_kind='department' AND object_id=ANY($2::uuid[])) OR (object_kind='position' AND object_id=ANY($3::uuid[]))) ORDER BY object_kind,object_id`, tenant, departments, positions)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var kind, object string
		var flags [6]bool
		if err := rows.Scan(&kind, &object, &flags[0], &flags[1], &flags[2], &flags[3], &flags[4], &flags[5]); err != nil {
			return nil, err
		}
		for _, p := range placements {
			if kind == "department" && p.Department != object || kind == "position" && p.Position != object {
				continue
			}
			for i, permission := range []string{"assign_enterprise", "assign_branch", "edit_departments", "move_departments", "hire", "dismiss"} {
				if flags[i] {
					bases = append(bases, domain.AssignmentBasis{Enterprise: tenant, Assignment: p.ID, Department: p.Department, Position: p.Position, SourceKind: kind, Object: object, Permission: permission})
				}
			}
		}
	}
	return bases, rows.Err()
}

func (r WorkspaceRepository) LockWorkAccess(ctx context.Context) error {
	_, err := r.DB.Q(ctx).Exec(ctx, "LOCK TABLE settings.memberships, settings.period_roles, settings.work_permissions, settings.work_restrictions IN SHARE MODE")
	return err
}

func (r WorkspaceRepository) StartUserPeriod(ctx context.Context, tenant, period, employee string) error {
	return r.StartEmploymentRole(ctx, tenant, period, employee, "user")
}

func (r WorkspaceRepository) StartEmploymentRole(ctx context.Context, tenant, period, employee, role string) error {
	_, err := r.DB.Q(ctx).Exec(ctx, `INSERT INTO settings.period_roles (tenant_id,period_id,employee_id,role)
		VALUES ($1,$2,$3,$4)`, tenant, period, employee, role)
	return err
}

// LockTransferRoles serializes source completion with changes to the actor and recipient.
func (r WorkspaceRepository) LockTransferRoles(ctx context.Context, tenant, actor, employee string) error {
	q := r.DB.Q(ctx)
	_, err := q.Exec(ctx, `SELECT employee_id FROM settings.memberships WHERE tenant_id=$1 AND ((issuer=$2 AND subject=$3) OR employee_id=$4) ORDER BY employee_id FOR UPDATE`, tenant, r.Issuer, actor, employee)
	if err != nil {
		return err
	}
	_, err = q.Exec(ctx, `SELECT period_id FROM settings.period_roles WHERE tenant_id=$1 AND employee_id=$2 ORDER BY period_id FOR UPDATE`, tenant, employee)
	return err
}

func (r WorkspaceRepository) SuspendPeriod(ctx context.Context, tenant, period string, operation uuid.UUID) error {
	_, err := r.DB.Q(ctx).Exec(ctx, `INSERT INTO settings.work_restrictions(tenant_id,period_id,operation_id) VALUES($1,$2,$3) ON CONFLICT (tenant_id,operation_id) DO NOTHING`, tenant, period, operation)
	return err
}

func (r WorkspaceRepository) ReleaseDismissalRestriction(ctx context.Context, tenant, period string, id uuid.UUID) error {
	_, err := r.DB.Q(ctx).Exec(ctx, `UPDATE settings.work_restrictions SET released_at=now() WHERE tenant_id=$1 AND period_id=$2 AND operation_id=$3 AND released_at IS NULL`, tenant, period, id)
	return err
}
