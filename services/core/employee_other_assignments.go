package main

import (
	"context"
	"errors"
	"net/http"

	"github.com/google/uuid"
	"neiroot/internal/contracts"
	"neiroot/internal/platform"
	ecosystemPG "neiroot/services/core/internal/modules/ecosystem/adapters/outbound"
	app "neiroot/services/core/internal/modules/ecosystem/application"
	settingsDomain "neiroot/services/core/internal/modules/settings/domain"
)

func (h employeeWorkspaceHTTP) otherEnterpriseAssignments(_ http.ResponseWriter, r *http.Request, source employeeSession) (any, error) {
	ctx, actor := r.Context(), source.actor.Subject
	result := contracts.OtherEnterpriseEmployeeAssignmentList{Items: []contracts.OtherEnterpriseEmployeeAssignments{}}
	var subject string
	var links []ecosystemPG.AssignmentOperation
	if err := source.workspace.DB.Within(ctx, source.tenant, func(ctx context.Context) error {
		if _, err := source.employees.Get(ctx, actor, source.tenant, source.employee); err != nil {
			return err
		}
		grants, err := source.members.Grants(ctx, source.tenant, []string{source.employee})
		if err != nil {
			return err
		}
		subject = grants[source.employee].Subject
		links, err = source.repo.AssignmentLinks(ctx, source.tenant, source.employee)
		return err
	}); err != nil {
		return result, err
	}
	if subject == "" && len(links) == 0 {
		return result, nil
	}
	var participations map[string]bool
	if subject != "" {
		var err error
		participations, err = h.workspaces.ParticipationIDs(ctx, h.issuer, subject)
		if err != nil {
			return result, err
		}
	}
	accessible, err := h.personal.Get(ctx, h.issuer, actor)
	if err != nil {
		return result, err
	}
	for _, enterprise := range accessible.Enterprises {
		if enterprise.ID == source.tenant ||
			(actor != subject && !settingsDomain.Role(enterprise.Role).CanManage()) {
			continue
		}
		var assignments contracts.OtherEnterpriseEmployeeAssignments
		if participations[enterprise.ID] {
			assignments, err = h.readOtherAssignments(ctx, actor, subject, enterprise.ID, "", nil)
		}
		for _, link := range links {
			if err != nil || len(assignments.Assignments) != 0 {
				break
			}
			switch {
			case link.Employee == "" && link.Transfer.TargetEnterprise == enterprise.ID:
				assignments, err = h.readOtherAssignments(ctx, actor, "", enterprise.ID, "", &link.Transfer)
			case link.Employee != "" && link.Transfer.SourceEnterprise == enterprise.ID:
				assignments, err = h.readOtherAssignments(ctx, actor, "", enterprise.ID, link.Transfer.SourceEmployee, nil)
			}
		}
		if err != nil {
			return result, err
		}
		if len(assignments.Assignments) != 0 {
			result.Items = append(result.Items, assignments)
		}
	}
	return result, nil
}

func (h employeeWorkspaceHTTP) readOtherAssignments(ctx context.Context, actor, subject, tenant, employee string, transfer *app.Transfer) (contracts.OtherEnterpriseEmployeeAssignments, error) {
	var result contracts.OtherEnterpriseEmployeeAssignments
	target, err := h.session(ctx, tenant)
	if err != nil {
		return result, err
	}
	defer target.workspace.DB.Pool.Close()
	if target.workspace.Archived {
		return result, nil
	}
	err = target.workspace.DB.Within(ctx, tenant, func(ctx context.Context) error {
		role, _, err := target.members.Membership(ctx, tenant, actor)
		if err != nil || (actor != subject && !role.CanManage()) {
			return err
		}
		switch {
		case transfer != nil:
			op, found, err := target.repo.AssignmentOperation(ctx, tenant, transfer.ID)
			if err != nil || !found || !op.Transfer.Equal(*transfer) || op.State != app.TransferAwaitingAccount {
				return err
			}
			employee = op.Employee
		case subject != "":
			_, employee, err = target.members.Membership(ctx, tenant, subject)
		}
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
