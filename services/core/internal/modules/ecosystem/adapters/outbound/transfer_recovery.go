package outbound

import (
	"context"
	"github.com/jackc/pgx/v5"
)

// Claim and advance the deadline in the same transaction. The first attempt
// is due after 5s, then 15s, 1m, 5m, 15m and 30m, including after a crash.
const retryDelay = " (ARRAY[5,15,60,300,900,1800])[least(a.retry_step+2,6)] * interval '1 second' "

func (r WorkspaceEmployees) RequireTransferDecision(ctx context.Context, tenant, id string) error {
	_, err := r.DB.Q(ctx).Exec(ctx, `UPDATE ecosystem.assignment_operations SET manual_only=true,
 retry_at=now()+interval '30 minutes' WHERE tenant_id=$1 AND operation_id=$2 AND state='target_assigned' AND NOT manual_only`, tenant, id)
	return err
}

type TransferSignal struct{ ID, Period, Destination string }

func (r WorkspaceEmployees) TransferSignals(ctx context.Context, tenant string) ([]TransferSignal, error) {
	rows, err := r.DB.Q(ctx).Query(ctx, `WITH due AS (
 SELECT operation_id,period_id FROM ecosystem.transfer_outbox WHERE tenant_id=$1 AND retry_at<=now()
 ORDER BY retry_at LIMIT 20 FOR UPDATE SKIP LOCKED)
 UPDATE ecosystem.transfer_outbox a SET retry_at=now()+`+retryDelay+`,retry_step=least(a.retry_step+1,5)
 FROM due WHERE a.tenant_id=$1 AND a.operation_id=due.operation_id AND a.period_id=due.period_id
 RETURNING a.operation_id::text,a.period_id::text,a.destination::text`, tenant)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[TransferSignal])
}

func (r WorkspaceEmployees) WakeTransfer(ctx context.Context, tenant, origin string, s TransferSignal) error {
	_, err := r.DB.Q(ctx).Exec(ctx, `UPDATE ecosystem.assignment_operations SET retry_at=least(retry_at,now())
 WHERE tenant_id=$1 AND operation_id=$2 AND state='target_assigned' AND target_employee_id IS NOT NULL
 AND (request->>'SourceEnterprise'=$3 OR (tenant_id::text=$3 AND target_period_id=$4))`, tenant, s.ID, origin, s.Period)
	return err
}

func (r WorkspaceEmployees) AckTransferSignal(ctx context.Context, tenant string, s TransferSignal) error {
	_, err := r.DB.Q(ctx).Exec(ctx, "DELETE FROM ecosystem.transfer_outbox WHERE tenant_id=$1 AND operation_id=$2 AND period_id=$3", tenant, s.ID, s.Period)
	return err
}
