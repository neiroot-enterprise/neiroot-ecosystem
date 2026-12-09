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
)

type assignmentWorkspaces struct {
	source, target employeeSession
	invitation     string
}

func (h employeeWorkspaceHTTP) assignmentOperation(w http.ResponseWriter, r *http.Request, source employeeSession) (any, error) {
	var input contracts.EnterpriseAssignmentOperationInput
	if err := platform.Decode(w, r, &input); err != nil {
		return nil, err
	}
	id := r.Header.Get("Idempotency-Key")
	for _, value := range []string{id, input.TargetEnterpriseId.String()} {
		if id, err := uuid.Parse(value); err != nil || id == uuid.Nil {
			return nil, platform.Fail(422, "invalid_assignment_operation", "Укажите предприятие и ключ операции.")
		}
	}
	department := ""
	if input.TargetDepartmentId != nil {
		if *input.TargetDepartmentId == uuid.Nil {
			return nil, platform.Fail(422, "invalid_assignment_operation", "Выберите действующий отдел.")
		}
		department = input.TargetDepartmentId.String()
	}
	if department == "" && !input.KeepSource {
		return nil, platform.Fail(422, "invalid_assignment_operation", "Выберите отдел для перевода.")
	}
	if input.SourceDepartmentId != "" {
		if _, err := uuid.Parse(input.SourceDepartmentId); err != nil {
			return nil, platform.Fail(422, "invalid_assignment_operation", "Выберите исходное назначение.")
		}
	}
	if source.tenant == input.TargetEnterpriseId.String() {
		return nil, platform.Fail(422, "same_enterprise", "Выберите другое предприятие.")
	}
	transfer := app.Transfer{ID: id, KeepSource: input.KeepSource, SourceEnterprise: source.tenant, SourceEmployee: source.employee,
		SourceDepartment: input.SourceDepartmentId, TargetEnterprise: input.TargetEnterpriseId.String(), TargetDepartment: department}
	return h.advanceAssignmentOperation(r.Context(), source, source.actor.Subject, transfer)
}

func (h employeeWorkspaceHTTP) advanceAssignmentOperation(ctx context.Context, source employeeSession, actor string, transfer app.Transfer) (contracts.EnterpriseAssignmentOperationResult, error) {
	target, err := h.session(ctx, transfer.TargetEnterprise)
	if err != nil {
		return contracts.EnterpriseAssignmentOperationResult{}, err
	}
	defer target.workspace.DB.Pool.Close()
	workspaces := &assignmentWorkspaces{source: source, target: target}
	state, err := (app.WorkspaceTransfers{Workspaces: workspaces}).Advance(ctx, actor, transfer)
	result := contracts.EnterpriseAssignmentOperationResult{State: contracts.EnterpriseAssignmentOperationResultState(state)}
	if workspaces.invitation != "" {
		result.InvitationUrl = &workspaces.invitation
	}
	return result, err
}

func (w *assignmentWorkspaces) PrepareTarget(ctx context.Context, actor string, transfer app.Transfer) (app.TransferState, error) {
	src, dst := w.source, w.target
	var person contracts.Employee
	var subject string
	if err := src.workspace.DB.Within(ctx, src.tenant, func(ctx context.Context) error {
		if !transfer.KeepSource {
			if err := src.settings.Authorize(ctx, src.tenant, actor, true); err != nil {
				return err
			}
		}
		var err error
		person, err = src.employees.Get(ctx, actor, src.tenant, transfer.SourceEmployee)
		if err != nil {
			return err
		}
		grants, err := src.members.Grants(ctx, src.tenant, []string{transfer.SourceEmployee})
		if err != nil {
			return err
		}
		subject = grants[transfer.SourceEmployee].Subject
		if subject == "" {
			return platform.Fail(409, "source_not_connected", "Сотрудник ещё не подключён к исходному предприятию.")
		}
		if err := src.repo.Lock(ctx, src.tenant, "assignment-op:"+transfer.ID); err != nil {
			return err
		}
		op, found, err := src.repo.AssignmentOperation(ctx, src.tenant, transfer.ID)
		if err != nil {
			return err
		}
		if found && (op.Transfer != transfer || op.Actor != actor || op.Employee != "") {
			return platform.Fail(409, "idempotency_conflict", "Ключ уже использован для другой операции.")
		}
		if !transfer.KeepSource && op.State != app.TransferCompleted {
			items, err := src.repo.Assignments(ctx, src.tenant, transfer.SourceEmployee, "active")
			if err != nil {
				return err
			}
			if !hasTransferSource(items, transfer.SourceDepartment) {
				return platform.Fail(409, "source_assignment_missing", "Исходное назначение недоступно для перевода.")
			}
		}
		if found {
			return nil
		}
		return src.repo.SaveAssignmentOperation(ctx, src.tenant, ecosystemPG.AssignmentOperation{
			Actor: actor, Transfer: transfer, State: app.TransferAwaitingInvitation,
		})
	}); err != nil {
		return "", err
	}
	var state app.TransferState
	err := dst.workspace.DB.Within(ctx, dst.tenant, func(ctx context.Context) error {
		if err := dst.settings.Authorize(ctx, dst.tenant, actor, true); err != nil {
			return err
		}
		if err := dst.repo.Lock(ctx, dst.tenant, "assignment-op:"+transfer.ID); err != nil {
			return err
		}
		op, found, err := dst.repo.AssignmentOperation(ctx, dst.tenant, transfer.ID)
		if err != nil {
			return err
		}
		if found && (op.Transfer != transfer || op.Actor != actor) {
			return platform.Fail(409, "idempotency_conflict", "Ключ уже использован для другой операции.")
		}
		if found && op.State != app.TransferAwaitingInvitation {
			state = op.State
			return nil
		}
		if !found {
			op = ecosystemPG.AssignmentOperation{Actor: actor, Transfer: transfer}
			if err := dst.repo.Lock(ctx, dst.tenant, "assignment-account:"+subject); err != nil {
				return err
			}
			_, op.Employee, err = dst.members.Membership(ctx, dst.tenant, subject)
			if err != nil {
				var failure *platform.Error
				if !errors.As(err, &failure) || failure.Code != "enterprise_forbidden" {
					return err
				}
				op.Employee, err = dst.repo.PendingEmployeeByEmail(ctx, dst.tenant, person.Email)
				if err != nil {
					return err
				}
				if op.Employee == "" {
					created, err := dst.employees.Create(ctx, actor, dst.tenant, transfer.ID, contracts.CreateEmployeeInput{
						FirstName: person.FirstName, LastName: person.LastName, MiddleName: person.MiddleName,
						Phone: person.Phone, Email: person.Email, Mode: "invite", Role: "user",
					})
					if err != nil {
						return err
					}
					op.Employee = created.Employee.ID
				}
			}
			if op.Employee == "" {
				return platform.Fail(409, "target_employee_missing", "В целевом предприятии нет карточки сотрудника.")
			}
		}
		if err := dst.repo.Lock(ctx, dst.tenant, "assign:"+op.Employee); err != nil {
			return err
		}
		grants, err := dst.members.Grants(ctx, dst.tenant, []string{op.Employee})
		if err != nil {
			return err
		}
		if transfer.TargetDepartment != "" {
			archived, err := dst.repo.DepartmentArchived(ctx, dst.tenant, transfer.TargetDepartment)
			if err != nil {
				return err
			}
			if archived {
				return platform.Fail(409, "department_archived", "Нельзя выбрать архивный отдел.")
			}
		}
		switch grants[op.Employee].Subject {
		case "":
			w.invitation, err = dst.settings.ExistingEmployeeInvitation(ctx, dst.tenant, op.Employee)
			if err != nil {
				return err
			}
			if w.invitation == "" {
				return platform.Fail(409, "invitation_inactive", "Приглашение больше не действует.")
			}
			state = app.TransferAwaitingInvitation
		case subject:
			items, err := dst.repo.Assignments(ctx, dst.tenant, op.Employee, "active")
			if err != nil {
				return err
			}
			if hasTargetAssignment(items, transfer.TargetDepartment) {
				return platform.Fail(409, "assignment_exists", "У сотрудника уже есть выбранное назначение.")
			}
			if err := dst.repo.Assign(ctx, dst.tenant, op.Employee, transfer.TargetDepartment, true); err != nil {
				return err
			}
			state = app.TransferTargetAssigned
			if transfer.KeepSource {
				state = app.TransferCompleted
			}
		default:
			return platform.Fail(409, "target_account_changed", "Карточка связана с другим аккаунтом.")
		}
		op.State = state
		return dst.repo.SaveAssignmentOperation(ctx, dst.tenant, op)
	})
	return state, err
}

func hasTargetAssignment(items contracts.EnterpriseEmployeeAssignmentList, department string) bool {
	for _, item := range items.Items {
		if item.DepartmentID == nil && department == "" || item.DepartmentID != nil && item.DepartmentID.String() == department {
			return true
		}
	}
	return false
}

func hasTransferSource(items contracts.EnterpriseEmployeeAssignmentList, department string) bool {
	for _, item := range items.Items {
		if item.DepartmentID == nil && department == "" && len(items.Items) == 1 {
			return true
		}
		if item.DepartmentID != nil && item.DepartmentID.String() == department {
			return true
		}
	}
	return false
}

func (w *assignmentWorkspaces) CompleteSource(ctx context.Context, actor string, transfer app.Transfer) error {
	src, dst := w.source, w.target
	err := src.workspace.DB.Within(ctx, src.tenant, func(ctx context.Context) error {
		if err := src.settings.Authorize(ctx, src.tenant, actor, true); err != nil {
			return err
		}
		if err := src.repo.Lock(ctx, src.tenant, "assign:"+transfer.SourceEmployee); err != nil {
			return err
		}
		op, found, err := src.repo.AssignmentOperation(ctx, src.tenant, transfer.ID)
		if err != nil {
			return err
		}
		if !found || op.Transfer != transfer || op.Actor != actor {
			return platform.Fail(409, "idempotency_conflict", "Ключ уже использован для другой операции.")
		}
		if op.State == app.TransferCompleted {
			return nil
		}
		items, err := src.repo.Assignments(ctx, src.tenant, transfer.SourceEmployee, "active")
		if err != nil {
			return err
		}
		if !hasTransferSource(items, transfer.SourceDepartment) {
			return platform.Fail(409, "source_assignment_missing", "Исходное назначение недоступно для перевода.")
		}
		if err := src.repo.Assign(ctx, src.tenant, transfer.SourceEmployee, transfer.SourceDepartment, false); err != nil {
			return err
		}
		return src.repo.SaveAssignmentOperation(ctx, src.tenant, ecosystemPG.AssignmentOperation{Actor: actor, Transfer: transfer, State: app.TransferCompleted})
	})
	if err != nil {
		return err
	}
	return dst.workspace.DB.Within(ctx, dst.tenant, func(ctx context.Context) error {
		if err := dst.repo.Lock(ctx, dst.tenant, "assignment-op:"+transfer.ID); err != nil {
			return err
		}
		op, _, err := dst.repo.AssignmentOperation(ctx, dst.tenant, transfer.ID)
		if err != nil {
			return err
		}
		op.State = app.TransferCompleted
		return dst.repo.SaveAssignmentOperation(ctx, dst.tenant, op)
	})
}

func (h employeeWorkspaceHTTP) resumeAssignmentOperations(ctx context.Context, tenant string, repo ecosystemPG.WorkspaceEmployees) {
	var pending []ecosystemPG.AssignmentOperation
	err := repo.DB.Within(ctx, tenant, func(ctx context.Context) error {
		var err error
		pending, err = repo.PendingAssignmentOperations(ctx, tenant)
		return err
	})
	if err != nil {
		return
	}
	for _, op := range pending {
		if ctx.Err() != nil {
			return
		}
		source, err := h.session(ctx, op.Transfer.SourceEnterprise)
		if err != nil {
			continue
		}
		_, _ = h.advanceAssignmentOperation(ctx, source, op.Actor, op.Transfer)
		source.workspace.DB.Pool.Close()
	}
}
