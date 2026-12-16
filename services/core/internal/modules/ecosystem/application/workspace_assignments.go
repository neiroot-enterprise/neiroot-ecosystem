package application

import (
	"context"

	"neiroot/internal/contracts"
	"neiroot/internal/platform"
	"neiroot/internal/security"
	"neiroot/services/core/internal/modules/ecosystem/domain"
)

type WorkspaceAssignmentRepository interface {
	OpenPeriod(context.Context, string, string) (string, error)
	SetDepartmentAssignment(context.Context, string, string, string, bool) error
	StartEmployment(context.Context, string, string) (string, error)
	Assignments(context.Context, string, string, string) (contracts.EnterpriseEmployeeAssignmentList, error)
	DepartmentArchived(context.Context, string, string) (bool, error)
	Assign(context.Context, string, string, string, bool) error
	Lock(context.Context, string, string) error
}

type WorkspaceAssignments struct {
	StartEmploymentRole func(context.Context, string, string, string, string) error
	Repo                WorkspaceAssignmentRepository
	Tx                  Transactions
	Employees           *Service
	AuthorizeUpdate     func(context.Context, string, string, string, contracts.UpdateEnterpriseEmployeeAssignmentsInput) error
	RevokeAccess        func(context.Context, string, string) error
}

// CreateEmployee assigns a card created directly in this enterprise. Cards
// prepared for an inter-enterprise operation are assigned after acceptance.
func (s WorkspaceAssignments) CreateEmployee(ctx context.Context, actor, tenant, key string, input Input, assignmentScope string, checkPlacements func(context.Context, string) error, addPlacements func(context.Context, string) error) (Result, error) {
	return s.Employees.create(ctx, actor, tenant, key, input, assignmentScope, checkPlacements, func(ctx context.Context, employee domain.Employee) error {
		period, err := s.Repo.StartEmployment(ctx, tenant, employee.ID)
		if err != nil {
			return err
		}
		if err := s.StartEmploymentRole(ctx, tenant, period, employee.ID, string(input.Role)); err != nil {
			return err
		}
		if addPlacements != nil {
			if err := addPlacements(ctx, period); err != nil {
				return err
			}
		}
		return s.Repo.Assign(ctx, employee.TenantID, employee.ID, "", true)
	})
}

func (s WorkspaceAssignments) Read(ctx context.Context, tenant, actor, employee, status string) (contracts.EnterpriseEmployeeAssignmentList, error) {
	var result contracts.EnterpriseEmployeeAssignmentList
	if status == "" {
		status = "active"
	}
	if status != "active" && status != "archived" && status != "all" {
		return result, platform.Fail(422, "invalid_status", "Выберите состояние назначений.")
	}
	err := s.Tx.Within(ctx, tenant, func(ctx context.Context) error {
		if _, err := s.Employees.Get(ctx, actor, tenant, employee); err != nil {
			return err
		}
		var err error
		result, err = s.Repo.Assignments(ctx, tenant, employee, status)
		return err
	})
	return result, err
}

func (s WorkspaceAssignments) Update(ctx context.Context, tenant, actor, employee string, input contracts.UpdateEnterpriseEmployeeAssignmentsInput) error {
	return s.Tx.Within(ctx, tenant, func(ctx context.Context) error {
		if err := s.AuthorizeUpdate(ctx, tenant, actor, employee, input); err != nil {
			return err
		}
		if _, err := s.Employees.Repo.Get(ctx, tenant, employee); err != nil {
			return err
		}
		if !containsEnterprise(input.Remove) || s.RevokeAccess == nil {
			return s.Apply(ctx, tenant, employee, input)
		}
		before, err := s.Repo.Assignments(ctx, tenant, employee, "all")
		if err != nil {
			return err
		}
		if err := s.Apply(ctx, tenant, employee, input); err != nil {
			return err
		}
		if len(before.Items) == 0 {
			return nil
		}
		after, err := s.Repo.Assignments(ctx, tenant, employee, "all")
		if err != nil {
			return err
		}
		if len(after.Items) != 0 {
			return nil
		}
		return s.RevokeAccess(ctx, tenant, employee)
	})
}

func (s WorkspaceAssignments) Apply(ctx context.Context, tenant, employee string, input contracts.UpdateEnterpriseEmployeeAssignmentsInput) error {
	if input.Add == nil || input.Remove == nil {
		return platform.Fail(422, "invalid_assignments", "Укажите добавляемые и снимаемые назначения.")
	}
	period, err := s.Repo.OpenPeriod(ctx, tenant, employee)
	if err != nil {
		return err
	}
	seen := map[string]bool{}
	for _, change := range []struct {
		targets []contracts.EnterpriseEmployeeAssignmentReference
		add     bool
	}{{input.Remove, false}, {input.Add, true}} {
		for _, target := range change.targets {
			department := ""
			if target.DepartmentID != nil {
				department = target.DepartmentID.String()
			}
			if seen[department] || (change.add && department != "" && seen[""] && containsEnterprise(input.Remove)) {
				return platform.Fail(422, "invalid_assignments", "Проверьте повторяющиеся или несовместимые назначения.")
			}
			seen[department] = true
			if department != "" {
				archived, err := s.Repo.DepartmentArchived(ctx, tenant, department)
				if err != nil {
					return err
				}
				if archived {
					return platform.Fail(409, "department_archived", "Назначения архивного отдела доступны для просмотра.")
				}
			}
			// Keep the directory entry and its period assignment in the same transaction.
			// Position assignments in this department have their own lifecycle.
			if period != "" && department != "" {
				if err := s.Repo.SetDepartmentAssignment(ctx, tenant, period, department, change.add); err != nil {
					return err
				}
			}
			if err := s.Repo.Assign(ctx, tenant, employee, department, change.add); err != nil {
				return err
			}
		}
	}
	return nil
}

func containsEnterprise(items []contracts.EnterpriseEmployeeAssignmentReference) bool {
	for _, item := range items {
		if item.DepartmentID == nil {
			return true
		}
	}
	return false
}

// OwnerAssignmentAccess connects ownership checks and the employee grant to Settings.
type OwnerAssignmentAccess struct {
	EmployeeID func(context.Context, string, string) (string, error)
	Grant      func(context.Context, string, string, security.Principal) error
}

func (s WorkspaceAssignments) AssignOwner(ctx context.Context, tenant string, actor security.Principal,
	target contracts.EnterpriseEmployeeAssignmentReference, access OwnerAssignmentAccess) (contracts.Employee, error) {
	var employee string
	err := s.Tx.Within(ctx, tenant, func(ctx context.Context) error {
		if err := s.Employees.Access.Authorize(ctx, tenant, actor.Subject, true); err != nil {
			return err
		}
		if err := s.Repo.Lock(ctx, tenant, "assign-owner"); err != nil {
			return err
		}
		var err error
		employee, err = access.EmployeeID(ctx, tenant, actor.Subject)
		if err != nil {
			return err
		}
		if employee == "" {
			employee, err = s.Employees.AddOwner(ctx, tenant, actor)
			if err != nil {
				return err
			}
			if err := access.Grant(ctx, tenant, employee, actor); err != nil {
				return err
			}
		}
		if err := s.Repo.Lock(ctx, tenant, "assign:"+employee); err != nil {
			return err
		}
		return s.Apply(ctx, tenant, employee, contracts.UpdateEnterpriseEmployeeAssignmentsInput{
			Add: []contracts.EnterpriseEmployeeAssignmentReference{target}, Remove: []contracts.EnterpriseEmployeeAssignmentReference{},
		})
	})
	if err != nil {
		return contracts.Employee{}, err
	}
	return s.Employees.Get(ctx, actor.Subject, tenant, employee)
}
