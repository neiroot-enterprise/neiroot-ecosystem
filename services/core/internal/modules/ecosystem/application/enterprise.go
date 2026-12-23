package application

import (
	"context"
	"errors"

	"neiroot/services/core/internal/modules/ecosystem/domain"
)

var (
	ErrEnterpriseIdentityRequired   = errors.New("enterprise creation requires a verified identity")
	ErrEnterpriseOnboardingRequired = errors.New("personal onboarding is incomplete")
	ErrInvalidEnterpriseKey         = errors.New("invalid enterprise operation key")
	ErrEnterpriseNameTaken          = errors.New("enterprise name taken")
	ErrEnterpriseKeyConflict        = errors.New("enterprise operation key already used with a different name")
)

type InvalidEnterpriseNameError struct{ cause error }

func (e *InvalidEnterpriseNameError) Error() string { return e.cause.Error() }

type Enterprise struct {
	ID   string
	Name string
}

type EnterpriseReservation struct {
	Enterprise
	Node, Database string
}

type EnterpriseRegistry interface {
	Reserve(ctx context.Context, issuer, subject, key, name string) (EnterpriseReservation, error)
	Publish(ctx context.Context, id string, prepare func() (int64, error)) error
}

type WorkspaceProvisioner interface {
	Prepare(ctx context.Context, reservation EnterpriseReservation, issuer, subject string) (int64, error)
}

type EnterpriseService struct {
	Registry   EnterpriseRegistry
	Workspaces WorkspaceProvisioner
}

func (s EnterpriseService) Create(ctx context.Context, issuer, subject, key, name string) (Enterprise, error) {
	if issuer == "" || subject == "" {
		return Enterprise{}, ErrEnterpriseIdentityRequired
	}
	name, err := domain.EnterpriseName(name)
	if err != nil {
		return Enterprise{}, &InvalidEnterpriseNameError{cause: err}
	}
	if len(key) < 16 || len(key) > 100 {
		return Enterprise{}, ErrInvalidEnterpriseKey
	}
	reservation, err := s.Registry.Reserve(ctx, issuer, subject, key, name)
	if err != nil {
		return Enterprise{}, err
	}
	if reservation.Name != name {
		return Enterprise{}, ErrEnterpriseKeyConflict
	}
	err = s.Registry.Publish(ctx, reservation.ID, func() (int64, error) {
		return s.Workspaces.Prepare(ctx, reservation, issuer, subject)
	})
	if err != nil {
		return Enterprise{}, err
	}
	return reservation.Enterprise, nil
}
