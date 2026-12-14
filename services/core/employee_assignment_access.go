package main

import (
	"context"

	"neiroot/internal/contracts"
	"neiroot/internal/platform"
	eco "neiroot/services/core/internal/modules/ecosystem/application"
	settings "neiroot/services/core/internal/modules/settings/application"
	"neiroot/services/core/internal/modules/settings/domain"
)

func (s employeeSession) authorizeAssignmentUpdate(ctx context.Context, tenant, actor, employee string, input contracts.UpdateEnterpriseEmployeeAssignmentsInput) error {
	return s.authorizeAssignmentChange(ctx, tenant, actor, employee, input, false, len(input.Remove) > 0)
}

// Positions without a department require enterprise-wide assignment rights.
func (s employeeSession) authorizePositionChange(ctx context.Context, tenant, actor, employee string, endsAssignment bool) error {
	return s.authorizeAssignmentChange(ctx, tenant, actor, employee, contracts.UpdateEnterpriseEmployeeAssignmentsInput{}, true, endsAssignment)
}

func (s employeeSession) authorizeAssignmentChange(ctx context.Context, tenant, actor, employee string, input contracts.UpdateEnterpriseEmployeeAssignmentsInput, enterpriseOnly, endsAssignment bool) error {
	if err := s.settings.CheckMutation(); err != nil {
		return err
	}
	if err := s.repo.CatalogLock(ctx, tenant, "", true); err != nil {
		return err
	}
	if err := s.repo.Lock(ctx, tenant, "assign:"+employee); err != nil {
		return err
	}
	if err := s.repo.LockEmploymentFacts(ctx); err != nil {
		return err
	}
	if err := s.members.LockWorkAccess(ctx); err != nil {
		return err
	}
	rights, err := (settings.WorkAccess{Membership: s.members, Participation: s.repo}).ForSubject(ctx, tenant, actor)
	if err != nil {
		return err
	}
	if rights.Owner {
		return nil
	}
	grants, err := s.members.Grants(ctx, tenant, []string{employee})
	if err != nil {
		return err
	}
	target := grants[employee]
	owner, err := s.repo.Owns(ctx, tenant, s.members.Issuer, target.Subject)
	if err != nil {
		return err
	}
	forbidden := platform.Fail(403, "assignment_forbidden", "Нет права изменять эти назначения.")
	if owner {
		return forbidden
	}
	if rights.Role == domain.Admin && rights.PeriodOpen && !rights.Suspended {
		return nil
	}
	if target.Subject == actor {
		return forbidden
	}
	if endsAssignment {
		period, err := s.repo.OpenPeriod(ctx, tenant, employee)
		if err != nil {
			return err
		}
		if target.Role == domain.Admin {
			return forbidden
		}
		if period != "" {
			recipient, err := s.members.PeriodAccess(ctx, tenant, employee, eco.EmploymentFacts{Period: period}, domain.AssignmentAccess{})
			if err != nil {
				return err
			}
			if recipient.Role == domain.Admin {
				return forbidden
			}
		}
	}
	if len(rights.Sources("assign_enterprise", nil)) > 0 {
		return nil
	}
	if enterpriseOnly {
		return forbidden
	}
	for _, refs := range [][]contracts.EnterpriseEmployeeAssignmentReference{input.Add, input.Remove} {
		for _, ref := range refs {
			if ref.DepartmentID == nil {
				return forbidden
			}
			department := ref.DepartmentID.String()
			path, err := s.repo.ActiveDepartmentPath(ctx, tenant, department)
			if err != nil {
				return err
			}
			if len(rights.Sources("assign_enterprise", path)) == 0 {
				return forbidden
			}
			bases, err := s.members.PlacementBases(ctx, tenant, []eco.EmploymentPlacement{{Department: department}})
			if err != nil {
				return err
			}
			for _, basis := range bases {
				action := basis.Permission
				if action == "assign_enterprise" {
					return forbidden
				}
				if action == "assign_branch" {
					continue
				}
				if len(rights.Sources(action, path)) == 0 {
					return forbidden
				}
			}
		}
	}
	if len(input.Add)+len(input.Remove) == 0 {
		return forbidden
	}
	return nil
}
