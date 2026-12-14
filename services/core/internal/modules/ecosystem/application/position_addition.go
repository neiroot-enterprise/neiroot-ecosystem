package application

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"github.com/google/uuid"
	"neiroot/internal/contracts"
	"neiroot/internal/platform"
)

type PositionAdditionRepository interface {
	OpenPeriod(context.Context, string, string) (string, error)
	AddPositionAssignment(context.Context, string, string, string) error
	ReadEmploymentCommand(context.Context, string, string, string, string, any) (bool, error)
	SaveEmploymentCommand(context.Context, string, string, string, string, string, any) error
}
type PositionAddition struct {
	Tx        Transactions
	Repo      PositionAdditionRepository
	Authorize func(context.Context, string, string, string) error
}

func (s PositionAddition) Execute(ctx context.Context, tenant, actor, employee, key string, input contracts.AddPeriodPositions) error {
	if input.PeriodId == uuid.Nil || len(input.Add) == 0 {
		return platform.Fail(422, "invalid_assignments", "Укажите период и должности для назначения.")
	}
	if len(key) < 16 || len(key) > 100 {
		return platform.Fail(400, "idempotency_required", "Необходим ключ повторной отправки.")
	}
	payload, err := json.Marshal(input)
	if err != nil {
		return err
	}
	fingerprint := fmt.Sprintf("add-positions:%s:%x", employee, sha256.Sum256(payload))
	return s.Tx.Within(ctx, tenant, func(ctx context.Context) error {
		if err := s.Authorize(ctx, tenant, actor, employee); err != nil {
			return err
		}
		period, err := s.Repo.OpenPeriod(ctx, tenant, employee)
		if err != nil {
			return err
		}
		if period != input.PeriodId.String() {
			return platform.Fail(409, "period_changed", "Период работы сотрудника изменился.")
		}
		var result struct{}
		found, err := s.Repo.ReadEmploymentCommand(ctx, tenant, actor, key, fingerprint, &result)
		if err != nil || found {
			return err
		}
		for _, placement := range input.Add {
			if placement.PositionId == uuid.Nil {
				return platform.Fail(422, "invalid_position", "Укажите должность.")
			}
			if err := s.Repo.AddPositionAssignment(ctx, tenant, period, placement.PositionId.String()); err != nil {
				return err
			}
		}
		return s.Repo.SaveEmploymentCommand(ctx, tenant, actor, key, "add_positions", fingerprint, result)
	})
}
