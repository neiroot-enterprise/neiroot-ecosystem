package application

import (
	"context"
	"github.com/google/uuid"
)

type Dismissal struct{ Tenant, Actor, Employee, Period, Key string }

type DismissalEmployment interface {
	DismissalResult(context.Context, Dismissal) (uuid.UUID, error)
	EndDismissedPeriod(context.Context, Dismissal, uuid.UUID) error
	Assign(context.Context, string, string, string, bool) error
}

type DismissalAccess interface {
	Revoke(context.Context, string, string) error
	RevokeAssignmentAccess(context.Context, string, string) error
}

// CompleteDismissal runs inside the authorized enterprise transaction.
func CompleteDismissal(ctx context.Context, d Dismissal, jobs DismissalEmployment, access DismissalAccess) (uuid.UUID, error) {
	id, err := jobs.DismissalResult(ctx, d)
	if err != nil || id != uuid.Nil {
		return id, err
	}
	id = uuid.New()
	if err = jobs.EndDismissedPeriod(ctx, d, id); err != nil {
		return uuid.Nil, err
	}
	if err = jobs.Assign(ctx, d.Tenant, d.Employee, "", false); err != nil {
		return uuid.Nil, err
	}
	if err = access.Revoke(ctx, d.Tenant, d.Employee); err != nil {
		return uuid.Nil, err
	}
	return id, access.RevokeAssignmentAccess(ctx, d.Tenant, d.Employee)
}
