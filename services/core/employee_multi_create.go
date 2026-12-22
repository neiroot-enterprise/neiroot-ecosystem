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

type initialEmployment struct {
	Role       contracts.AssignableRole
	Placements []app.EmploymentPlacement
}

type additionalHire struct {
	card contracts.Employee
	initialEmployment
}

func initialPlacements(input *[]contracts.WorkPlacement) ([]app.EmploymentPlacement, error) {
	rows, err := employmentPlacements(input)
	if err != nil {
		return nil, err
	}
	seen := map[app.EmploymentPlacement]bool{}
	for _, row := range rows {
		if seen[row] || row.Department == uuid.Nil.String() || row.Position == uuid.Nil.String() {
			return nil, platform.Fail(422, "invalid_placement", "Проверьте отделы и должности. Назначения не должны повторяться.")
		}
		seen[row] = true
	}
	return rows, nil
}

func (s employeeSession) checkInitial(ctx context.Context, actor, employee string, plan initialEmployment) error {
	if plan.Role == "admin" {
		role, err := s.members.Role(ctx, s.tenant, actor)
		if err != nil {
			return err
		}
		if role != "owner" {
			return platform.Fail(403, "forbidden", "Создавать администратора может только владелец предприятия.")
		}
	}
	if len(plan.Placements) == 0 {
		return nil
	}
	if err := s.authorizeAssignmentChange(ctx, s.tenant, actor, employee, plan.Placements, "", nil, false); err != nil {
		return err
	}
	for _, row := range plan.Placements {
		if row.Department != "" {
			if _, err := s.repo.ActiveDepartmentPath(ctx, s.tenant, row.Department); err != nil {
				return err
			}
		}
		if row.Position != "" {
			pos, err := s.repo.GetPosition(ctx, s.tenant, row.Position)
			if err != nil {
				return err
			}
			if pos.Archived {
				return platform.Fail(409, "position_archived", "Нельзя выбрать архивную должность.")
			}
		}
	}
	return nil
}

func (h employeeWorkspaceHTTP) createWorkspaceEmployee(w http.ResponseWriter, r *http.Request, source employeeSession) (any, error) {
	var input struct {
		contracts.CreateEmployeeInput
		AdditionalEmployments   []contracts.AdditionalEmployment `json:"additionalEmployments"`
		Placements              *[]contracts.WorkPlacement       `json:"placements"`
		AdditionalEnterpriseIDs []uuid.UUID                      `json:"additionalEnterpriseIds"`
	}
	if err := platform.Decode(w, r, &input); err != nil {
		return nil, err
	}
	if input.Mode == "invite" && len(input.AdditionalEnterpriseIDs) > 0 {
		return nil, platform.Fail(422, "invalid_assignment_enterprises", "Укажите роль для каждого выбранного предприятия.")
	}
	ctx, actor := r.Context(), source.actor.Subject
	key := r.Header.Get("Idempotency-Key")
	if len(input.AdditionalEmployments) > 0 && len(input.AdditionalEnterpriseIDs) > 0 {
		return nil, platform.Fail(422, "invalid_assignment_enterprises", "Используйте один список предприятий.")
	}
	legacy := len(input.AdditionalEnterpriseIDs) > 0
	for _, id := range input.AdditionalEnterpriseIDs {
		input.AdditionalEmployments = append(input.AdditionalEmployments, contracts.AdditionalEmployment{EnterpriseId: id, Role: "user"})
	}
	ids := make([]string, 0, len(input.AdditionalEmployments))
	plans := map[string]initialEmployment{}
	for _, item := range input.AdditionalEmployments {
		tenant := item.EnterpriseId.String()
		if item.EnterpriseId == uuid.Nil || tenant == source.tenant || plans[tenant].Role != "" || !item.Role.Valid() {
			return nil, platform.Fail(422, "invalid_assignment_enterprises", "Проверьте предприятия и роли.")
		}
		rows, err := initialPlacements(item.Placements)
		if err != nil {
			return nil, err
		}
		plans[tenant] = initialEmployment{Role: item.Role, Placements: rows}
		ids = append(ids, tenant)
	}
	slices.Sort(ids)
	for _, tenant := range ids {
		if err := h.authorizeEmployeeCreation(ctx, actor, tenant, plans[tenant]); err != nil {
			return nil, err
		}
	}
	scope := ""
	if len(ids) != 0 {
		scope = ":" + strings.Join(ids, ",")
		if !legacy {
			encoded, err := json.Marshal(plans)
			if err != nil {
				return nil, err
			}
			scope = ":employments:" + string(encoded)
		}
	}
	placements, err := initialPlacements(input.Placements)
	if err != nil {
		return nil, err
	}
	if input.Mode == "invite" && len(ids) > 0 {
		plans[source.tenant] = initialEmployment{Role: input.Role, Placements: placements}
		encoded, err := json.Marshal(placements)
		if err != nil {
			return nil, err
		}
		return h.createInvitationBatch(ctx, source, key, input.CreateEmployeeInput, scope+":placements:"+string(encoded), plans)
	}
	var check, add func(context.Context, string) error
	if len(placements) > 0 {
		encoded, err := json.Marshal(placements)
		if err != nil {
			return nil, err
		}
		scope += ":placements:" + string(encoded)
		check = func(ctx context.Context, employee string) error {
			return source.checkInitial(ctx, actor, employee, initialEmployment{Role: input.Role, Placements: placements})
		}
		add = func(ctx context.Context, period string) error {
			return source.addEmploymentPlacements(ctx, period, placements)
		}
	}
	created, err := source.assignments.CreateEmployee(ctx, actor, source.tenant, key, input.CreateEmployeeInput, scope, check, add)
	if err != nil {
		var failure *platform.Error
		if created.Employee.ID != "" && errors.As(err, &failure) && failure.Code == "account_exists" {
			// Recover only the card committed by this operation, never a contact match.
			card, readErr := source.employees.Get(ctx, actor, source.tenant, created.Employee.ID)
			if readErr == nil && card.AccessState == "error" {
				w.Header().Set("X-Created-Employee-Id", card.ID)
			}
		}
		return nil, err
	}
	for _, tenant := range ids {
		operationKey := uuid.NewSHA1(uuid.NameSpaceOID, []byte("employee-create:"+source.tenant+":"+created.Employee.ID+":"+tenant))
		transfer := app.Transfer{
			ID: operationKey.String(), KeepSource: true, SourceEnterprise: source.tenant,
			SourceEmployee: created.Employee.ID, TargetEnterprise: tenant,
		}
		if _, err := h.advanceAssignmentOperation(ctx, source, actor, transfer, &additionalHire{created.Employee, plans[tenant]}); err != nil {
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

func (h employeeWorkspaceHTTP) authorizeEmployeeCreation(ctx context.Context, actor, tenant string, plan initialEmployment) error {
	target, err := h.session(ctx, tenant)
	if err != nil {
		return err
	}
	defer target.workspace.DB.Pool.Close()
	return target.workspace.DB.Within(ctx, tenant, func(ctx context.Context) error {
		if _, err := target.authorizeHire(ctx, actor, true); err != nil {
			return err
		}
		// The target employee does not exist yet. Repeat with the actual ID inside the target transaction.
		return target.checkInitial(ctx, actor, platform.UUID(), plan)
	})
}
