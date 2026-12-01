package application

import (
	"context"
	"neiroot/internal/platform"
	"neiroot/services/core/internal/modules/ecosystem/domain"
)

type Enterprise struct {
	ID   string `json:"id"`
	Name string `json:"name"`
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
		return Enterprise{}, platform.Fail(401, "unauthenticated", "Войдите в аккаунт.")
	}
	name, err := domain.Name(name)
	if err != nil {
		return Enterprise{}, platform.Fail(422, "invalid_name", err.Error())
	}
	if len(key) < 16 || len(key) > 100 {
		return Enterprise{}, platform.Fail(422, "invalid_idempotency_key", "Укажите ключ операции длиной от 16 до 100 байт.")
	}
	reservation, err := s.Registry.Reserve(ctx, issuer, subject, key, name)
	if err != nil {
		return Enterprise{}, err
	}
	if reservation.Name != name {
		return Enterprise{}, platform.Fail(409, "idempotency_conflict", "Ключ уже использован для другого запроса.")
	}
	err = s.Registry.Publish(ctx, reservation.ID, func() (int64, error) {
		return s.Workspaces.Prepare(ctx, reservation, issuer, subject)
	})
	if err != nil {
		return Enterprise{}, err
	}
	return reservation.Enterprise, nil
}
