package outbound

import (
	"context"
	"errors"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"neiroot/internal/platform"
	app "neiroot/services/core/internal/modules/ecosystem/application"
)

func (r WorkspaceEmployees) DismissalResult(ctx context.Context, d app.Dismissal) (app.DismissalOutcome, error) {
	return r.DismissalCommandResult(ctx, d, "dismiss:"+d.Employee+":"+d.Period)
}

func (r WorkspaceEmployees) DismissalCommandResult(ctx context.Context, d app.Dismissal, expected string) (app.DismissalOutcome, error) {
	var out app.DismissalOutcome
	var fingerprint string
	err := r.DB.Q(ctx).QueryRow(ctx, `SELECT o.id,o.state,o.version,c.fingerprint FROM ecosystem.employment_commands c JOIN ecosystem.employment_operations o ON o.tenant_id=c.tenant_id AND o.id=c.operation_id WHERE c.tenant_id=$1 AND c.actor=$2 AND c.request_key=$3`, d.Tenant, d.Actor, d.Key).Scan(&out.ID, &out.State, &out.Version, &fingerprint)
	if errors.Is(err, pgx.ErrNoRows) {
		return app.DismissalOutcome{}, nil
	}
	if err == nil && fingerprint != expected {
		return app.DismissalOutcome{}, platform.Fail(409, "idempotency_conflict", "Ключ уже использован для другой команды.")
	}
	return out, err
}

func (r WorkspaceEmployees) PendingDismissal(ctx context.Context, d app.Dismissal) (app.DismissalOutcome, error) {
	var out app.DismissalOutcome
	err := r.DB.Q(ctx).QueryRow(ctx, `SELECT id,state,version FROM ecosystem.employment_operations WHERE tenant_id=$1 AND period_id=$2 AND kind='dismissal' AND state IN ('awaiting_reconciliation','awaiting_decision') AND EXISTS(SELECT 1 FROM ecosystem.employment_periods WHERE tenant_id=$1 AND id=$2 AND employee_id=$3 AND is_open)`, d.Tenant, d.Period, d.Employee).Scan(&out.ID, &out.State, &out.Version)
	if errors.Is(err, pgx.ErrNoRows) {
		return app.DismissalOutcome{}, nil
	}
	return out, err
}

func (r WorkspaceEmployees) RecordDismissal(ctx context.Context, d app.Dismissal) (app.DismissalOutcome, error) {
	q := r.DB.Q(ctx)
	out, err := r.PendingDismissal(ctx, d)
	if err == nil && out.ID == uuid.Nil {
		out, err = r.startDismissal(ctx, d)
	}
	if err != nil {
		return out, err
	}
	_, err = q.Exec(ctx, `INSERT INTO ecosystem.employment_commands(tenant_id,actor,request_key,fingerprint,operation_id) VALUES($1,$2,$3,$4,$5)`, d.Tenant, d.Actor, d.Key, "dismiss:"+d.Employee+":"+d.Period, out.ID)
	return out, err
}

func (r WorkspaceEmployees) startDismissal(ctx context.Context, d app.Dismissal) (app.DismissalOutcome, error) {
	q := r.DB.Q(ctx)
	out := app.DismissalOutcome{ID: uuid.New(), State: "completed", Version: 1}
	var pending, unknown bool
	err := q.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM ecosystem.assignment_operations WHERE tenant_id=$1 AND target_employee_id=$2 AND target_period_id=$3 AND state NOT IN ('completed','stopped')), EXISTS(SELECT 1 FROM ecosystem.assignment_operations WHERE tenant_id=$1 AND target_employee_id=$2 AND target_period_id IS NULL AND state NOT IN ('completed','stopped')) FROM ecosystem.employment_periods WHERE tenant_id=$1 AND employee_id=$2 AND id=$3 AND is_open`, d.Tenant, d.Employee, d.Period).Scan(&pending, &unknown)
	if errors.Is(err, pgx.ErrNoRows) {
		return out, platform.Fail(409, "period_changed", "Период работы уже изменился.")
	}
	if err != nil {
		return out, err
	}
	if unknown {
		return out, platform.Fail(409, "target_period_unknown", "Период работы перевода требует сверки.")
	}
	if pending {
		if !d.WaitElapsed {
			return out, app.ErrTransferUnconfirmed
		}
		out.State = "awaiting_reconciliation"
	} else {
		if err = r.CloseDismissedPeriod(ctx, d); err != nil {
			return out, err
		}
	}
	_, err = q.Exec(ctx, `INSERT INTO ecosystem.employment_operations(tenant_id,id,kind,period_id,initiator,completed_by,state) VALUES($1,$2,'dismissal',$3,$4,CASE WHEN $5='completed' THEN $4 ELSE NULL END,$5)`, d.Tenant, out.ID, d.Period, d.Actor, out.State)
	return out, err
}

func (r WorkspaceEmployees) CloseDismissedPeriod(ctx context.Context, d app.Dismissal) error {
	q := r.DB.Q(ctx)
	tag, err := q.Exec(ctx, `UPDATE ecosystem.employment_periods SET is_open=false,ended_at=now() WHERE tenant_id=$1 AND id=$2 AND employee_id=$3 AND is_open`, d.Tenant, d.Period, d.Employee)
	if err != nil {
		return err
	}
	if tag.RowsAffected() != 1 {
		return platform.Fail(409, "period_changed", "Период работы изменился.")
	}
	_, err = q.Exec(ctx, `UPDATE ecosystem.work_assignments SET state='ended',ended_at=now() WHERE tenant_id=$1 AND period_id=$2 AND state IN ('active','suspended')`, d.Tenant, d.Period)
	return err
}

// Only the recorded destination outcome for this exact period permits reconciliation.
const readyDismissals = ` FROM ecosystem.employment_operations d
 JOIN ecosystem.employment_periods p ON p.tenant_id=d.tenant_id AND p.id=d.period_id
 WHERE d.tenant_id=$1 AND d.kind='dismissal' AND d.state='awaiting_reconciliation' AND p.is_open
 AND EXISTS (SELECT 1 FROM ecosystem.assignment_operations t WHERE t.tenant_id=d.tenant_id AND t.target_period_id=p.id AND t.target_employee_id=p.employee_id AND t.state IN ('completed','stopped'))
 AND NOT EXISTS (SELECT 1 FROM ecosystem.assignment_operations t WHERE t.tenant_id=d.tenant_id AND t.target_employee_id=p.employee_id AND (t.target_period_id=p.id OR t.target_period_id IS NULL) AND t.state NOT IN ('completed','stopped'))`

func (r WorkspaceEmployees) ReadyDismissals(ctx context.Context, tenant string) ([]uuid.UUID, error) {
	rows, err := r.DB.Q(ctx).Query(ctx, "SELECT d.id"+readyDismissals+" ORDER BY d.updated_at,d.id LIMIT 20", tenant)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowTo[uuid.UUID])
}
func (r WorkspaceEmployees) ReadDismissalCandidate(ctx context.Context, tenant string, id uuid.UUID) (app.Dismissal, bool, error) {
	return r.readReadyDismissal(ctx, tenant, id, "")
}
func (r WorkspaceEmployees) ReadyDismissal(ctx context.Context, tenant string, id uuid.UUID) (app.Dismissal, bool, error) {
	return r.readReadyDismissal(ctx, tenant, id, " FOR UPDATE OF d")
}
func (r WorkspaceEmployees) readReadyDismissal(ctx context.Context, tenant string, id uuid.UUID, lock string) (app.Dismissal, bool, error) {
	d := app.Dismissal{Tenant: tenant}
	err := r.DB.Q(ctx).QueryRow(ctx, "SELECT p.employee_id::text,d.period_id::text,d.initiator"+readyDismissals+" AND d.id=$2"+lock, tenant, id).Scan(&d.Employee, &d.Period, &d.Actor)
	if errors.Is(err, pgx.ErrNoRows) {
		return d, false, nil
	}
	return d, err == nil, err
}
func (r WorkspaceEmployees) ResolveDismissal(ctx context.Context, d app.Dismissal, id uuid.UUID, state string) error {
	_, err := r.DB.Q(ctx).Exec(ctx, `UPDATE ecosystem.employment_operations SET state=$3,version=version+1,updated_at=now(),completed_by=CASE WHEN $3='completed' THEN initiator ELSE NULL END WHERE tenant_id=$1 AND id=$2 AND state='awaiting_reconciliation'`, d.Tenant, id, state)
	return err
}

func (r WorkspaceEmployees) DismissalTarget(ctx context.Context, tenant string, id uuid.UUID) (app.Dismissal, error) {
	d := app.Dismissal{Tenant: tenant}
	err := r.DB.Q(ctx).QueryRow(ctx, `SELECT p.employee_id::text,d.period_id::text FROM ecosystem.employment_operations d JOIN ecosystem.employment_periods p ON p.tenant_id=d.tenant_id AND p.id=d.period_id WHERE d.tenant_id=$1 AND d.id=$2 AND d.kind='dismissal'`, tenant, id).Scan(&d.Employee, &d.Period)
	if errors.Is(err, pgx.ErrNoRows) {
		return d, platform.Fail(404, "operation_not_found", "Операция не найдена.")
	}
	return d, err
}

func (r WorkspaceEmployees) SaveDismissalDecision(ctx context.Context, d app.Dismissal, id uuid.UUID, version int, state, fingerprint string) (app.DismissalOutcome, error) {
	q := r.DB.Q(ctx)
	out := app.DismissalOutcome{ID: id, State: state}
	err := q.QueryRow(ctx, `UPDATE ecosystem.employment_operations o SET state=$4,version=version+1,updated_at=now(),completed_by=$5
 WHERE tenant_id=$1 AND id=$2 AND version=$3 AND state='awaiting_decision' AND kind='dismissal' AND period_id=$6
 AND EXISTS(SELECT 1 FROM ecosystem.employment_periods p WHERE p.tenant_id=o.tenant_id AND p.id=o.period_id AND p.employee_id=$7 AND p.is_open)
 RETURNING version`, d.Tenant, id, version, state, d.Actor, d.Period, d.Employee).Scan(&out.Version)
	if errors.Is(err, pgx.ErrNoRows) {
		return out, platform.Fail(409, "operation_changed", "Состояние запроса или период работы изменились.")
	}
	if err != nil {
		return out, err
	}
	_, err = q.Exec(ctx, `INSERT INTO ecosystem.employment_commands(tenant_id,actor,request_key,fingerprint,operation_id) VALUES($1,$2,$3,$4,$5)`, d.Tenant, d.Actor, d.Key, fingerprint, id)
	return out, err
}
