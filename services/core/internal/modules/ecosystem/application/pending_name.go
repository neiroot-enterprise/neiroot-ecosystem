package application

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"github.com/google/uuid"
	"neiroot/internal/contracts"
	"neiroot/internal/platform"
	"neiroot/internal/security"
	"neiroot/services/core/internal/modules/ecosystem/domain"
)

type PendingNameRepository interface {
	OpenPeriod(context.Context, string, string) (string, error)
	Get(context.Context, string, string) (domain.Employee, error)
	ApplyInvitationProfile(context.Context, string, string, domain.Employee) error
	ReadEmploymentCommand(context.Context, string, string, string, string, any) (bool, error)
	SaveEmploymentCommand(context.Context, string, string, string, string, string, any) error
}
type PendingNameCorrection struct {
	Tx        Transactions
	Repo      PendingNameRepository
	Access    Access
	LockGrant func(context.Context, string, string) error
	Authorize func(context.Context, string, string) error
}

func (s PendingNameCorrection) Execute(ctx context.Context, tenant, enterpriseName, employee, actor, key string, input contracts.PendingEmployeeNameCorrection) (contracts.WorkCorrected, error) {
	if input.PeriodId == uuid.Nil || (input.FirstName == nil && input.LastName == nil && input.MiddleName == nil) {
		return contracts.WorkCorrected{}, platform.Fail(422, "invalid_correction", "Укажите период работы и изменение ФИО.")
	}
	if len(key) < 16 || len(key) > 100 {
		return contracts.WorkCorrected{}, platform.Fail(400, "idempotency_required", "Необходим ключ повторной отправки.")
	}
	var result contracts.WorkCorrected
	payload, err := json.Marshal(input)
	if err != nil {
		return contracts.WorkCorrected{}, err
	}
	fingerprint := fmt.Sprintf("employee-name:%s:%x", employee, sha256.Sum256(payload))
	err = s.Tx.Within(ctx, tenant, func(ctx context.Context) error {
		if err := s.Authorize(ctx, tenant, actor); err != nil {
			return err
		}
		if err := s.LockGrant(ctx, tenant, employee); err != nil {
			return err
		}
		period, err := s.Repo.OpenPeriod(ctx, tenant, employee)
		if err != nil {
			return err
		}
		if period != input.PeriodId.String() {
			return platform.Fail(409, "period_changed", "Период работы сотрудника изменился.")
		}
		grants, err := s.Access.Grants(ctx, tenant, []string{employee})
		if err != nil {
			return err
		}
		record, err := s.Repo.Get(ctx, tenant, employee)
		if err != nil {
			return err
		}
		if grants[employee].Subject != "" || record.AccessState != "pending" {
			return platform.Fail(409, "already_active", "Исправление доступно до подключения аккаунта.")
		}
		found, err := s.Repo.ReadEmploymentCommand(ctx, tenant, actor, key, fingerprint, &result)
		if err != nil || found {
			return err
		}
		name := security.PersonName{LastName: record.LastName, FirstName: record.FirstName, MiddleName: record.MiddleName}
		if input.FirstName != nil {
			name.FirstName = *input.FirstName
		}
		if input.LastName != nil {
			name.LastName = *input.LastName
		}
		if input.MiddleName != nil {
			name.MiddleName = *input.MiddleName
		}
		profile, err := EmployeeProfile(name, record.Phone, record.Email)
		if err != nil {
			return err
		}
		if err = s.Repo.ApplyInvitationProfile(ctx, tenant, employee, profile); err != nil {
			return err
		}
		tenantID, employeeID := uuid.MustParse(tenant), uuid.MustParse(employee)
		connected := false
		result.Card = contracts.WorkCard{
			CardEnterpriseId: &tenantID, CardEmployeeId: &employeeID,
			Profile: contracts.WorkProfile{
				FullName: profile.FullName, FirstName: &profile.FirstName,
				LastName: &profile.LastName, MiddleName: &profile.MiddleName,
			},
			Places: []contracts.WorkPlace{{
				EmployeeId: employeeID, EnterpriseId: tenantID, Name: enterpriseName,
				Connected: &connected, Period: &contracts.WorkPeriod{Id: input.PeriodId, State: contracts.WorkPeriodStateOpen},
				AllowedActions: []string{"correctPendingEmployeeName"},
			}},
		}
		return s.Repo.SaveEmploymentCommand(ctx, tenant, actor, key, "employee_name_correction", fingerprint, result)
	})
	return result, err
}
