package outbound

import (
	"context"
	"errors"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"neiroot/internal/platform"
	app "neiroot/services/core/internal/modules/ecosystem/application"
)

func (r WorkspaceEmployees) DismissalResult(ctx context.Context, d app.Dismissal) (uuid.UUID, error) {
	var id uuid.UUID
	var fingerprint string
	err := r.DB.Q(ctx).QueryRow(ctx, `SELECT operation_id,fingerprint FROM ecosystem.employment_commands WHERE tenant_id=$1 AND actor=$2 AND request_key=$3`, d.Tenant, d.Actor, d.Key).Scan(&id, &fingerprint)
	if errors.Is(err, pgx.ErrNoRows) {
		return uuid.Nil, nil
	}
	if err == nil && fingerprint != "dismiss:"+d.Employee+":"+d.Period {
		return uuid.Nil, platform.Fail(409, "idempotency_conflict", "Ключ уже использован для другой команды.")
	}
	return id, err
}

func (r WorkspaceEmployees) EndDismissedPeriod(ctx context.Context, d app.Dismissal, id uuid.UUID) error {
	q := r.DB.Q(ctx)
	var pending bool
	err := q.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM ecosystem.assignment_operations WHERE tenant_id=$1 AND target_employee_id=$2 AND (target_period_id=$3 OR target_period_id IS NULL) AND state NOT IN ('completed','stopped'))`, d.Tenant, d.Employee, d.Period).Scan(&pending)
	if err != nil {
		return err
	}
	if pending {
		return platform.Fail(409, "transfer_pending", "Увольнение ожидает сверки перевода.")
	}
	tag, err := q.Exec(ctx, `UPDATE ecosystem.employment_periods SET is_open=false,ended_at=now() WHERE tenant_id=$1 AND employee_id=$2 AND id=$3 AND is_open`, d.Tenant, d.Employee, d.Period)
	if err != nil {
		return err
	}
	if tag.RowsAffected() != 1 {
		return platform.Fail(409, "period_changed", "Период работы уже изменился.")
	}
	if _, err = q.Exec(ctx, `UPDATE ecosystem.work_assignments SET state='ended',ended_at=now() WHERE tenant_id=$1 AND period_id=$2 AND state IN ('active','suspended')`, d.Tenant, d.Period); err != nil {
		return err
	}
	if _, err = q.Exec(ctx, `INSERT INTO ecosystem.employment_operations(tenant_id,id,kind,period_id,initiator,completed_by,state) VALUES($1,$2,'dismissal',$3,$4,$4,'completed')`, d.Tenant, id, d.Period, d.Actor); err != nil {
		return err
	}
	_, err = q.Exec(ctx, `INSERT INTO ecosystem.employment_commands(tenant_id,actor,request_key,fingerprint,operation_id) VALUES($1,$2,$3,$4,$5)`, d.Tenant, d.Actor, d.Key, "dismiss:"+d.Employee+":"+d.Period, id)
	return err
}
