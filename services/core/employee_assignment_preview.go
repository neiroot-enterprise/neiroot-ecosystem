package main

import (
	"context"
	"crypto/sha256"
	"encoding/binary"
	"encoding/json"

	"github.com/google/uuid"
	"neiroot/internal/contracts"
	"neiroot/internal/platform"
	eco "neiroot/services/core/internal/modules/ecosystem/application"
	"neiroot/services/core/internal/modules/settings/domain"
)

func (s employeeSession) previewAssignment(ctx context.Context, input contracts.WorkPreviewInput) (contracts.WorkPreview, error) {
	var result contracts.WorkPreview
	p := input.Placement
	if input.EmployeeId == nil || input.Permissions != nil || input.DepartmentId != nil || input.PositionId != nil || (p.DepartmentId == nil && p.PositionId == nil) {
		return result, platform.Fail(422, "invalid_preview", "Укажите сотрудника и выбранное назначение.")
	}
	employee := input.EmployeeId.String()
	var place eco.EmploymentPlacement
	if p.DepartmentId != nil {
		place.Department = p.DepartmentId.String()
	}
	if p.PositionId != nil {
		place.Position = p.PositionId.String()
	}
	placements := []eco.EmploymentPlacement{place}
	err := s.workspace.DB.Within(ctx, s.tenant, func(ctx context.Context) error {
		if err := s.authorizeAssignmentChange(ctx, s.tenant, s.actor.Subject, employee, placements, "", nil, false); err != nil {
			return err
		}
		facts, err := s.repo.EmploymentFacts(ctx, s.tenant, employee)
		if err != nil {
			return err
		}
		if facts.Period == "" {
			return platform.Fail(409, "period_changed", "У сотрудника нет открытого периода работы.")
		}
		var path []string
		if place.Department != "" {
			path, err = s.repo.ActiveDepartmentPath(ctx, s.tenant, place.Department)
			if err != nil {
				return err
			}
		}
		if place.Position != "" {
			if _, err = s.repo.PolicyAssignments(ctx, s.tenant, "position", place.Position); err != nil {
				return err
			}
		}
		bases, err := s.members.PlacementBases(ctx, s.tenant, placements)
		if err != nil {
			return err
		}
		rights := previewRights(s.tenant, p.DepartmentId, bases)
		result.AllowedActions = []string{"save"}
		consequences := []string{"После сохранения назначение будет добавлено в текущий период работы сотрудника."}
		for _, existing := range facts.Placements {
			if existing.Department == place.Department && existing.Position == place.Position {
				result.AllowedActions = []string{}
				reasons := []string{"duplicate_assignment"}
				result.BlockedReasons = &reasons
				consequences = []string{"Такое назначение уже действует."}
				break
			}
		}
		result.Rights = &rights
		result.Consequences = &consequences
		data, err := json.Marshal([]any{s.tenant, employee, facts, place, path, result})
		if err != nil {
			return err
		}
		sum := sha256.Sum256(data)
		result.Version = int(binary.BigEndian.Uint64(sum[:8])>>12) + 1
		return nil
	})
	return result, err
}

func previewRights(tenant string, department *uuid.UUID, bases []domain.AssignmentBasis) []contracts.WorkRight {
	rights := []contracts.WorkRight{}
	indexes := map[string]int{}
	for _, basis := range bases {
		scope := contracts.WorkScope{EnterpriseId: uuid.MustParse(tenant)}
		switch basis.Permission {
		case "assign_branch", "edit_departments", "move_departments":
			if department == nil {
				continue
			}
			scope.DepartmentId = department
		}
		index, ok := indexes[basis.Permission]
		if !ok {
			index = len(rights)
			indexes[basis.Permission] = index
			rights = append(rights, contracts.WorkRight{Action: basis.Permission, Scope: scope})
		}
		object := uuid.MustParse(basis.Object)
		rights[index].Sources = append(rights[index].Sources, contracts.WorkSource{Kind: contracts.WorkSourceKind(basis.SourceKind), ObjectId: &object, Scope: scope})
	}
	return rights
}
