package application

import (
	"context"
	"errors"
	"github.com/google/uuid"
)

var ErrTransferUnconfirmed = errors.New("transfer outcome not confirmed")

type Dismissal struct {
	Tenant, Actor, Employee, Period, Key string
	WaitElapsed                          bool
}

type DismissalOutcome struct {
	ID      uuid.UUID
	State   string
	Version int
}

type DismissalEmployment interface {
	DismissalResult(context.Context, Dismissal) (DismissalOutcome, error)
	RecordDismissal(context.Context, Dismissal) (DismissalOutcome, error)
	Assign(context.Context, string, string, string, bool) error
}

type DismissalAccess interface {
	SuspendPeriod(context.Context, string, string, uuid.UUID) error
	Revoke(context.Context, string, string) error
	RevokeAssignmentAccess(context.Context, string, string) error
}

// CompleteDismissal runs inside the authorized enterprise transaction.
func CompleteDismissal(ctx context.Context, d Dismissal, jobs DismissalEmployment, access DismissalAccess) (DismissalOutcome, error) {
	out, err := jobs.DismissalResult(ctx, d)
	if err != nil || out.ID != uuid.Nil {
		return out, err
	}
	out, err = jobs.RecordDismissal(ctx, d)
	if err != nil {
		return out, err
	}
	if out.State == "awaiting_reconciliation" || out.State == "awaiting_decision" {
		return out, access.SuspendPeriod(ctx, d.Tenant, d.Period, out.ID)
	}
	return out, RevokeDismissedAccess(ctx, d, jobs, access)
}

func RevokeDismissedAccess(ctx context.Context, d Dismissal, jobs DismissalEmployment, access DismissalAccess) error {
	if err := jobs.Assign(ctx, d.Tenant, d.Employee, "", false); err != nil {
		return err
	}
	if err := access.Revoke(ctx, d.Tenant, d.Employee); err != nil {
		return err
	}
	return access.RevokeAssignmentAccess(ctx, d.Tenant, d.Employee)
}
