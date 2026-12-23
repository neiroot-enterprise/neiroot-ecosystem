package outbound

import (
	"context"
	"errors"
	"neiroot/internal/platform"
	"strconv"

	"github.com/jackc/pgx/v5"
	app "neiroot/services/core/internal/modules/ecosystem/application"
)

type AssignmentOperation struct {
	Transfer                        app.Transfer
	Actor, Employee                 string
	TargetPeriod                    string
	TargetPeriodClosed              bool
	ManualOnly                      bool
	RecordRejection                 bool
	RejectionCode, RejectionMessage string
	State                           app.TransferState
}

func (r WorkspaceEmployees) AssignmentOperation(ctx context.Context, tenant, id string) (AssignmentOperation, bool, error) {
	var op AssignmentOperation
	err := r.DB.Q(ctx).QueryRow(ctx, `SELECT actor,request,coalesce(target_employee_id::text,''),state,coalesce(target_period_id::text,''),target_period_closed,record_rejection,rejection_code,rejection_message,manual_only
		FROM ecosystem.assignment_operations WHERE tenant_id=$1 AND operation_id=$2`, tenant, id).
		Scan(&op.Actor, &op.Transfer, &op.Employee, &op.State, &op.TargetPeriod, &op.TargetPeriodClosed, &op.RecordRejection, &op.RejectionCode, &op.RejectionMessage, &op.ManualOnly)
	if errors.Is(err, pgx.ErrNoRows) {
		return op, false, nil
	}
	return op, err == nil, err
}

func (r WorkspaceEmployees) SaveAssignmentOperation(ctx context.Context, tenant string, op AssignmentOperation) error {
	_, err := r.DB.Q(ctx).Exec(ctx, `INSERT INTO ecosystem.assignment_operations
		(tenant_id,operation_id,actor,request,target_employee_id,state,target_period_id,target_period_closed,record_rejection,rejection_code,rejection_message)
		VALUES($1,$2,$3,$4,nullif($5,'')::uuid,$6,nullif($7,'')::uuid,$8,$9,$10,$11)
		ON CONFLICT (tenant_id,operation_id) DO UPDATE SET state=excluded.state,target_period_id=coalesce(assignment_operations.target_period_id,excluded.target_period_id),target_period_closed=excluded.target_period_closed,rejection_code=excluded.rejection_code,rejection_message=excluded.rejection_message,updated_at=now()`,
		tenant, op.Transfer.ID, op.Actor, op.Transfer, op.Employee, op.State, op.TargetPeriod, op.TargetPeriodClosed, op.RecordRejection, op.RejectionCode, op.RejectionMessage)
	return err
}

func (r WorkspaceEmployees) PendingAssignmentOperations(ctx context.Context, tenant string) ([]AssignmentOperation, error) {
	rows, err := r.DB.Q(ctx).Query(ctx, `WITH next AS (
		SELECT operation_id FROM ecosystem.assignment_operations
		WHERE tenant_id=$1 AND target_employee_id IS NOT NULL AND state NOT IN ('completed','stopped')
		AND retry_at<=now() ORDER BY retry_at,operation_id LIMIT 20 FOR UPDATE SKIP LOCKED
	)
	UPDATE ecosystem.assignment_operations a SET
 retry_at=now()+CASE WHEN a.manual_only THEN interval '30 minutes' WHEN a.state='target_assigned' THEN `+retryDelay+` ELSE interval '5 seconds' END,
 retry_step=least(a.retry_step+1,5)
	FROM next WHERE a.tenant_id=$1 AND a.operation_id=next.operation_id
	RETURNING a.actor,a.request,a.state`, tenant)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []AssignmentOperation
	for rows.Next() {
		var op AssignmentOperation
		if err := rows.Scan(&op.Actor, &op.Transfer, &op.State); err != nil {
			return nil, err
		}
		out = append(out, op)
	}
	return out, rows.Err()
}

// AssignmentLinks finds the other end of an addition before a subject is
// available in the participation registry.
func (r WorkspaceEmployees) AssignmentLinks(ctx context.Context, tenant, employee string) ([]AssignmentOperation, error) {
	rows, err := r.DB.Q(ctx).Query(ctx, `SELECT actor,request,coalesce(target_employee_id::text,''),state
		FROM ecosystem.assignment_operations WHERE tenant_id=$1 AND request->>'KeepSource'='true'
		AND ((target_employee_id IS NULL AND request->>'SourceEmployee'=$2::text)
			OR (target_employee_id=$2::uuid AND state='awaiting_account'))
		ORDER BY updated_at DESC, operation_id`, tenant, employee)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var links []AssignmentOperation
	for rows.Next() {
		var link AssignmentOperation
		if err := rows.Scan(&link.Actor, &link.Transfer, &link.Employee, &link.State); err != nil {
			return nil, err
		}
		links = append(links, link)
	}
	return links, rows.Err()
}

func (r WorkspaceEmployees) DirectoryOrigins(ctx context.Context, tenant string) (map[string]app.EmployeeDirectoryCardRef, error) {
	rows, err := r.DB.Q(ctx).Query(ctx, `SELECT target_employee_id::text,request->>'SourceEnterprise',request->>'SourceEmployee'
		FROM ecosystem.assignment_operations WHERE tenant_id=$1 AND state='awaiting_account'
		AND target_employee_id IS NOT NULL AND request->>'KeepSource'='true'`, tenant)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	origins := make(map[string]app.EmployeeDirectoryCardRef)
	for rows.Next() {
		var employee string
		var origin app.EmployeeDirectoryCardRef
		if err := rows.Scan(&employee, &origin.EnterpriseID, &origin.EmployeeID); err != nil {
			return nil, err
		}
		origins[employee] = origin
	}
	return origins, rows.Err()
}

func (r WorkspaceEmployees) AwaitsSourceAccount(ctx context.Context, tenant, employee string) (bool, error) {
	var pending bool
	err := r.DB.Q(ctx).QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM ecosystem.assignment_operations
		WHERE tenant_id=$1 AND target_employee_id=$2 AND state='awaiting_account')`, tenant, employee).Scan(&pending)
	return pending, err
}

func (r WorkspaceEmployees) PendingEmployeeByEmail(ctx context.Context, tenant, email string) (string, error) {
	var employee string
	err := r.DB.Q(ctx).QueryRow(ctx, `SELECT id::text FROM ecosystem.employees
		WHERE tenant_id=$1 AND lower(email)=lower($2) AND access_state='pending'`, tenant, email).Scan(&employee)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", nil
	}
	return employee, err
}

func (r WorkspaceEmployees) TransferHistory(ctx context.Context, tenant string, t app.Transfer) (string, int, string, error) {
	var period, state string
	var version int
	err := r.DB.Q(ctx).QueryRow(ctx, `SELECT o.period_id::text,o.version,o.state FROM ecosystem.employment_operations o JOIN ecosystem.employment_periods p ON p.tenant_id=o.tenant_id AND p.id=o.period_id WHERE o.tenant_id=$1 AND o.id=$2 AND o.kind='transfer' AND p.employee_id=$3 AND o.peer_enterprise_id=$4`, tenant, t.ID, t.SourceEmployee, t.TargetEnterprise).Scan(&period, &version, &state)
	if errors.Is(err, pgx.ErrNoRows) {
		err = platform.Fail(409, "source_period_unknown", "Исходный период перевода требует сверки.")
	}
	return period, version, state, err
}

func continueFingerprint(id string, c app.ContinueTransfer) string {
	return "continue:" + id + ":" + strconv.Itoa(c.Version)
}

func (r WorkspaceEmployees) HasContinueCommand(ctx context.Context, tenant, id string, c app.ContinueTransfer) (bool, error) {
	var fp string
	err := r.DB.Q(ctx).QueryRow(ctx, `SELECT fingerprint FROM ecosystem.employment_commands WHERE tenant_id=$1 AND actor=$2 AND request_key=$3`, tenant, c.Executor, c.Key).Scan(&fp)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	if fp != continueFingerprint(id, c) {
		return false, platform.Fail(409, "idempotency_conflict", "Ключ уже использован для другой команды.")
	}
	return true, nil
}
func (r WorkspaceEmployees) SaveContinueCommand(ctx context.Context, tenant, id string, c app.ContinueTransfer) error {
	_, err := r.DB.Q(ctx).Exec(ctx, `INSERT INTO ecosystem.employment_commands(tenant_id,actor,request_key,fingerprint,operation_id) VALUES($1,$2,$3,$4,$5)`, tenant, c.Executor, c.Key, continueFingerprint(id, c), id)
	return err
}

// PendingTransferIDs selects only the source side. Visibility is checked before pagination.
func (r WorkspaceEmployees) PendingTransferIDs(ctx context.Context, tenant string) ([]string, error) {
	rows, err := r.DB.Q(ctx).Query(ctx, `SELECT a.operation_id::text FROM ecosystem.assignment_operations a
 JOIN ecosystem.employment_operations e ON e.tenant_id=a.tenant_id AND e.id=a.operation_id
 WHERE a.tenant_id=$1 AND e.kind='transfer' AND e.state='pending' AND a.target_employee_id IS NULL
 ORDER BY a.updated_at DESC,a.operation_id`, tenant)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	return pgx.CollectRows(rows, pgx.RowTo[string])
}
