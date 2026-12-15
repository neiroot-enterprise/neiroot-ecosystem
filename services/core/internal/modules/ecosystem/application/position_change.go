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

type PositionChangeRepository interface {
	OpenPeriod(context.Context, string, string) (string, error)
	AddPositionAssignment(context.Context, string, string, string, string, string) error
	EndPositionAssignment(context.Context, string, string, string, string) error
	ReadEmploymentCommand(context.Context, string, string, string, string, any) (bool, error)
	SaveEmploymentCommand(context.Context, string, string, string, string, string, any) error
}
type PositionChange struct {
	Tx        Transactions
	Repo      PositionChangeRepository
	Authorize func(context.Context, string, string, string, contracts.ChangePeriodPositions) error
}

func (s PositionChange) Execute(ctx context.Context, tenant, actor, employee, key string, input contracts.ChangePeriodPositions) error {
	if input.PeriodId == uuid.Nil || (input.Add == nil && input.Remove == nil && input.Replace == nil) || (input.Add != nil && len(*input.Add) == 0) || (input.Remove != nil && len(*input.Remove) == 0) || (input.Replace != nil && len(*input.Replace) == 0) {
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
		if err := s.Authorize(ctx, tenant, actor, employee, input); err != nil {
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
		type addition struct {
			id         string
			position   uuid.UUID
			department string
		}
		var additions []addition
		if input.Remove != nil {
			for _, id := range *input.Remove {
				if err := s.Repo.EndPositionAssignment(ctx, tenant, period, id.String(), ""); err != nil {
					return err
				}
			}
		}
		if input.Replace != nil {
			for _, change := range *input.Replace {
				next := platform.UUID()
				if err := s.Repo.EndPositionAssignment(ctx, tenant, period, change.AssignmentId.String(), next); err != nil {
					return err
				}
				item := addition{id: next, position: change.Target.PositionId}
				if change.Target.DepartmentId != nil {
					item.department = change.Target.DepartmentId.String()
				}
				additions = append(additions, item)
			}
		}
		if input.Add != nil {
			for _, target := range *input.Add {
				item := addition{id: platform.UUID(), position: target.PositionId}
				if target.DepartmentId != nil {
					item.department = target.DepartmentId.String()
				}
				additions = append(additions, item)
			}
		}
		for _, item := range additions {
			if item.position == uuid.Nil {
				return platform.Fail(422, "invalid_position", "Укажите должность.")
			}
			if err := s.Repo.AddPositionAssignment(ctx, tenant, period, item.position.String(), item.department, item.id); err != nil {
				return err
			}
		}
		return s.Repo.SaveEmploymentCommand(ctx, tenant, actor, key, "change_positions", fingerprint, result)
	})
}
