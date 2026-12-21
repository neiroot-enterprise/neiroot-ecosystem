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
	EndPeriodAssignment(context.Context, string, string, string, string) (string, error)
	Assign(context.Context, string, string, string, bool) error
	ReadEmploymentCommand(context.Context, string, string, string, string, any) (bool, error)
	SaveEmploymentCommand(context.Context, string, string, string, string, string, any) error
}
type PositionChange struct {
	ChangeRole func(context.Context, string, string, string, string) error
	Tx         Transactions
	Repo       PositionChangeRepository
	Authorize  func(context.Context, string, string, string, contracts.ChangePeriodPositions) error
}

func (s PositionChange) Execute(ctx context.Context, tenant, actor, employee, key string, input contracts.ChangePeriodPositions) error {
	if input.PeriodId == uuid.Nil || (input.Add == nil && input.Remove == nil && input.Replace == nil) || (input.Add != nil && len(*input.Add) == 0) || (input.Remove != nil && len(*input.Remove) == 0) || (input.Replace != nil && len(*input.Replace) == 0) {
		return platform.Fail(422, "invalid_assignments", "Укажите период и изменения назначений.")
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
		if input.Role != nil {
			if s.ChangeRole == nil {
				return platform.Fail(403, "forbidden", "Изменение роли недоступно.")
			}
			if err := s.ChangeRole(ctx, tenant, employee, string(*input.Role), period); err != nil {
				return err
			}
		}
		type addition struct {
			id     string
			target contracts.PeriodPositionAddition
		}
		var additions []addition
		// Only a department without a position has a matching direct directory link.
		end := func(id, successor string) error {
			department, err := s.Repo.EndPeriodAssignment(ctx, tenant, period, id, successor)
			if err != nil || department == "" {
				return err
			}
			return s.Repo.Assign(ctx, tenant, employee, department, false)
		}
		if input.Remove != nil {
			for _, id := range *input.Remove {
				if err := end(id.String(), ""); err != nil {
					return err
				}
			}
		}
		if input.Replace != nil {
			for _, change := range *input.Replace {
				next := platform.UUID()
				if err := end(change.AssignmentId.String(), next); err != nil {
					return err
				}
				additions = append(additions, addition{next, change.Target})
			}
		}
		if input.Add != nil {
			for _, target := range *input.Add {
				additions = append(additions, addition{platform.UUID(), target})
			}
		}
		for _, item := range additions {
			var department, position string
			if id := item.target.DepartmentId; id != nil {
				department = id.String()
			}
			if id := item.target.PositionId; id != nil {
				position = id.String()
			}
			if department == "" && position == "" {
				return platform.Fail(422, "invalid_assignments", "Выберите отдел или должность.")
			}
			if err := s.Repo.AddPositionAssignment(ctx, tenant, period, position, department, item.id); err != nil {
				return err
			}
			if position == "" {
				if err := s.Repo.Assign(ctx, tenant, employee, department, true); err != nil {
					return err
				}
			}
		}
		return s.Repo.SaveEmploymentCommand(ctx, tenant, actor, key, "change_positions", fingerprint, result)
	})
}
