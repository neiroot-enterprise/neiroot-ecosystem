package outbound

import (
	"context"
	"errors"
	"github.com/jackc/pgx/v5"
	"neiroot/internal/contracts"
)

func (r WorkspaceRepository) WorkPolicy(ctx context.Context, tenant, kind, id string) (contracts.WorkPolicy, error) {
	p := contracts.WorkPolicy{Version: 1, Permissions: []contracts.WorkPermission{}}
	var flags [6]bool
	err := r.DB.Q(ctx).QueryRow(ctx, `SELECT version,hire,assign_enterprise,assign_branch,dismiss,edit_departments,move_departments FROM settings.work_permissions WHERE tenant_id=$1 AND object_kind=$2 AND object_id=$3`, tenant, kind, id).Scan(&p.Version, &flags[0], &flags[1], &flags[2], &flags[3], &flags[4], &flags[5])
	if errors.Is(err, pgx.ErrNoRows) {
		return p, nil
	}
	for i, permission := range []contracts.WorkPermission{"hire", "assign_enterprise", "assign_branch", "dismiss", "edit_departments", "move_departments"} {
		if flags[i] {
			p.Permissions = append(p.Permissions, permission)
		}
	}
	return p, err
}

func (r WorkspaceRepository) SetWorkPolicy(ctx context.Context, tenant, kind, id string, permissions []contracts.WorkPermission) error {
	enabled := map[contracts.WorkPermission]bool{}
	for _, p := range permissions {
		enabled[p] = true
	}
	_, err := r.DB.Q(ctx).Exec(ctx, `INSERT INTO settings.work_permissions(tenant_id,object_kind,object_id,version,hire,assign_enterprise,assign_branch,dismiss,edit_departments,move_departments)
 VALUES($1,$2,$3,2,$4,$5,$6,$7,$8,$9) ON CONFLICT(tenant_id,object_kind,object_id) DO UPDATE SET version=settings.work_permissions.version+1,hire=excluded.hire,assign_enterprise=excluded.assign_enterprise,assign_branch=excluded.assign_branch,dismiss=excluded.dismiss,edit_departments=excluded.edit_departments,move_departments=excluded.move_departments`, tenant, kind, id, enabled["hire"], enabled["assign_enterprise"], enabled["assign_branch"], enabled["dismiss"], enabled["edit_departments"], enabled["move_departments"])
	return err
}
