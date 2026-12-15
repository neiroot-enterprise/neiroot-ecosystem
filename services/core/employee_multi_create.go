package main

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"slices"
	"strings"

	"github.com/google/uuid"
	"neiroot/internal/contracts"
	"neiroot/internal/platform"
	app "neiroot/services/core/internal/modules/ecosystem/application"
)

func (h employeeWorkspaceHTTP) createWorkspaceEmployee(w http.ResponseWriter, r *http.Request, source employeeSession) (any, error) {
	var input struct {
		contracts.CreateEmployeeInput
		Placements              *[]contracts.WorkPlacement `json:"placements"`
		AdditionalEnterpriseIDs []uuid.UUID                `json:"additionalEnterpriseIds"`
	}
	if err := platform.Decode(w, r, &input); err != nil {
		return nil, err
	}
	if input.Mode == "invite" && len(input.AdditionalEnterpriseIDs) > 0 {
		return nil, platform.Fail(422, "invalid_assignment_enterprises", "Для приглашения выберите одно предприятие.")
	}
	ctx, actor := r.Context(), source.actor.Subject
	key := r.Header.Get("Idempotency-Key")
	ids := make([]string, 0, len(input.AdditionalEnterpriseIDs))
	seen := map[string]bool{source.tenant: true}
	for _, id := range input.AdditionalEnterpriseIDs {
		tenant := id.String()
		if id == uuid.Nil || seen[tenant] {
			return nil, platform.Fail(422, "invalid_assignment_enterprises", "Проверьте выбранные предприятия.")
		}
		seen[tenant] = true
		ids = append(ids, tenant)
	}
	slices.Sort(ids)
	for _, tenant := range ids {
		if err := h.authorizeEmployeeCreation(ctx, actor, tenant); err != nil {
			return nil, err
		}
	}
	scope := ""
	if len(ids) != 0 {
		scope = ":" + strings.Join(ids, ",")
	}
	placements, err := employmentPlacements(input.Placements)
	if err != nil {
		return nil, err
	}
	var check, add func(context.Context, string) error
	if len(placements) > 0 {
		encoded, err := json.Marshal(placements)
		if err != nil {
			return nil, err
		}
		scope += ":placements:" + string(encoded)
		check = func(ctx context.Context, employee string) error {
			return source.authorizeAssignmentChange(ctx, source.tenant, actor, employee, placements, "", nil, false)
		}
		add = func(ctx context.Context, period string) error {
			return source.addEmploymentPlacements(ctx, period, placements)
		}
	}
	created, err := source.assignments.CreateEmployee(ctx, actor, source.tenant, key, input.CreateEmployeeInput, scope, check, add)
	if err != nil {
		return nil, err
	}
	for _, tenant := range ids {
		operationKey := uuid.NewSHA1(uuid.NameSpaceOID, []byte("employee-create:"+source.tenant+":"+created.Employee.ID+":"+tenant))
		transfer := app.Transfer{
			ID: operationKey.String(), KeepSource: true, SourceEnterprise: source.tenant,
			SourceEmployee: created.Employee.ID, TargetEnterprise: tenant,
		}
		if _, err := h.advanceAssignmentOperation(ctx, source, actor, transfer, &created.Employee); err != nil {
			var failure *platform.Error
			if errors.As(err, &failure) {
				return nil, platform.Fail(failure.Status, failure.Code,
					"Карточка создана в первом предприятии. Не удалось завершить все назначения. "+failure.Message)
			}
			return nil, platform.Fail(503, "employee_assignments_pending",
				"Карточка создана в первом предприятии. Повторите сохранение для завершения назначений.")
		}
	}
	return created, nil
}

func (h employeeWorkspaceHTTP) authorizeEmployeeCreation(ctx context.Context, actor, tenant string) error {
	target, err := h.session(ctx, tenant)
	if err != nil {
		return err
	}
	defer target.workspace.DB.Pool.Close()
	return target.workspace.DB.Within(ctx, tenant, func(ctx context.Context) error {
		_, err := target.authorizeHire(ctx, actor, true)
		return err
	})
}
