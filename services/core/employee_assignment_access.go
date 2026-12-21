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
	var targets []eco.EmploymentPlacement
	for _, refs := range [][]contracts.EnterpriseEmployeeAssignmentReference{input.Add, input.Remove} {
		for _, ref := range refs {
			var target eco.EmploymentPlacement
			if ref.DepartmentID != nil {
				target.Department = ref.DepartmentID.String()
			}
			targets = append(targets, target)
		}
	}
	return s.authorizeAssignmentChange(ctx, tenant, actor, employee, targets, "", nil, len(input.Remove) > 0)
}

func (s employeeSession) authorizePositionChange(ctx context.Context, tenant, actor, employee string, input contracts.ChangePeriodPositions) error {
	var targets []eco.EmploymentPlacement
	var sources []string
	appendTarget := func(ref contracts.PeriodPositionAddition) {
		var target eco.EmploymentPlacement
		if ref.PositionId != nil {
			target.Position = ref.PositionId.String()
		}
		if ref.DepartmentId != nil {
			target.Department = ref.DepartmentId.String()
		}
		targets = append(targets, target)
	}
	if input.Add != nil {
		for _, ref := range *input.Add {
			appendTarget(ref)
		}
	}
	if input.Remove != nil {
		for _, id := range *input.Remove {
			sources = append(sources, id.String())
		}
	}
	if input.Replace != nil {
		for _, change := range *input.Replace {
			sources = append(sources, change.AssignmentId.String())
			appendTarget(change.Target)
		}
	}
	return s.authorizeAssignmentChange(ctx, tenant, actor, employee, targets, input.PeriodId.String(), sources, len(sources) > 0)
}

func (s employeeSession) authorizeAssignmentChange(ctx context.Context, tenant, actor, employee string, targets []eco.EmploymentPlacement, periodID string, sources []string, endsAssignment bool) error {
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
	for _, id := range sources {
		source, err := s.repo.AssignmentPlacement(ctx, tenant, employee, periodID, id)
		if err != nil {
			return err
		}
		targets = append(targets, source)
	}
	for _, placement := range targets {
		if placement.Department == "" {
			return forbidden
		}
		path, err := s.repo.ActiveDepartmentPath(ctx, tenant, placement.Department)
		if err != nil {
			return err
		}
		if len(rights.Sources("assign_enterprise", path)) == 0 {
			return forbidden
		}
		bases, err := s.members.PlacementBases(ctx, tenant, []eco.EmploymentPlacement{placement})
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
	if len(targets) == 0 {
		return forbidden
	}
	return nil
}
