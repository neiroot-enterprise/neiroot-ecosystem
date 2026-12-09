package main

import (
	"context"
	"errors"
	"net/http"

	"github.com/google/uuid"
	"neiroot/internal/contracts"
	"neiroot/internal/platform"
	settingsDomain "neiroot/services/core/internal/modules/settings/domain"
)

func (h employeeWorkspaceHTTP) otherEnterpriseAssignments(_ http.ResponseWriter, r *http.Request, source employeeSession) (any, error) {
	ctx, actor := r.Context(), source.actor.Subject
	result := contracts.OtherEnterpriseEmployeeAssignmentList{Items: []contracts.OtherEnterpriseEmployeeAssignments{}}
	var subject string
	if err := source.workspace.DB.Within(ctx, source.tenant, func(ctx context.Context) error {
		if _, err := source.employees.Get(ctx, actor, source.tenant, source.employee); err != nil {
			return err
		}
		grants, err := source.members.Grants(ctx, source.tenant, []string{source.employee})
		subject = grants[source.employee].Subject
		return err
	}); err != nil {
		return result, err
	}
	if subject == "" {
		return result, nil
	}
	participations, err := h.workspaces.ParticipationIDs(ctx, h.issuer, subject)
	if err != nil || len(participations) == 0 {
		return result, err
	}
	accessible, err := h.personal.Get(ctx, h.issuer, actor)
	if err != nil {
		return result, err
	}
	for _, enterprise := range accessible.Enterprises {
		if enterprise.ID == source.tenant || !participations[enterprise.ID] ||
			(actor != subject && !settingsDomain.Role(enterprise.Role).CanManage()) {
			continue
		}
		assignments, err := h.readOtherAssignments(ctx, actor, subject, enterprise.ID)
		if err != nil {
			return result, err
		}
		if len(assignments.Assignments) != 0 {
			result.Items = append(result.Items, assignments)
		}
	}
	return result, nil
}

func (h employeeWorkspaceHTTP) readOtherAssignments(ctx context.Context, actor, subject, tenant string) (contracts.OtherEnterpriseEmployeeAssignments, error) {
	var result contracts.OtherEnterpriseEmployeeAssignments
	target, err := h.session(ctx, tenant)
	if err != nil {
		return result, err
	}
	defer target.workspace.DB.Pool.Close()
	err = target.workspace.DB.Within(ctx, tenant, func(ctx context.Context) error {
		role, _, err := target.members.Membership(ctx, tenant, actor)
		if err != nil || (actor != subject && !role.CanManage()) {
			return err
		}
		_, employee, err := target.members.Membership(ctx, tenant, subject)
		if err != nil || employee == "" {
			return err
		}
		items, err := target.assignments.Read(ctx, tenant, actor, employee, "all")
		if err == nil {
			result = contracts.OtherEnterpriseEmployeeAssignments{
				EnterpriseId: uuid.MustParse(tenant), EnterpriseName: target.workspace.Name,
				Archived: target.workspace.Archived, Assignments: items.Items,
			}
		}
		return err
	})
	var failure *platform.Error
	if errors.As(err, &failure) && (failure.Code == "enterprise_forbidden" || failure.Code == "employee_not_found") {
		return result, nil
	}
	return result, err
}
