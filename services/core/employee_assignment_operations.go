package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"time"

	"github.com/google/uuid"
	"neiroot/internal/contracts"
	"neiroot/internal/platform"
	ecosystemPG "neiroot/services/core/internal/modules/ecosystem/adapters/outbound"
	app "neiroot/services/core/internal/modules/ecosystem/application"
	settings "neiroot/services/core/internal/modules/settings/application"
	settingsDomain "neiroot/services/core/internal/modules/settings/domain"
)

type assignmentWorkspaces struct {
	source, target employeeSession
	invitation     string
}

func (h employeeWorkspaceHTTP) assignmentOperation(w http.ResponseWriter, r *http.Request, source employeeSession) (any, error) {
	var raw json.RawMessage
	if err := platform.Decode(w, r, &raw); err != nil {
		return nil, err
	}
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(raw, &fields); err != nil {
		return nil, platform.Fail(400, "invalid_request", "Ожидается объект операции.")
	}
	r.Body = io.NopCloser(bytes.NewReader(raw))
	if _, ok := fields["kind"]; ok {
		return h.workTransfer(w, r, source)
	}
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
	if err == nil && state == app.TransferCompleted {
		if err := target.members.PublishPending(ctx, target.tenant, h.workspaces.PublishParticipation); err != nil {
			return contracts.EnterpriseAssignmentOperationResult{}, platform.Fail(503, "participation_pending",
				"Назначение сохранено. Повторите запрос для обновления личной экосистемы.")
		}
	}
	if state == app.TransferAwaitingAccount {
		// The assignment is already saved. Only linking the account is deferred.
		state = app.TransferCompleted
	}
	result := contracts.EnterpriseAssignmentOperationResult{State: contracts.EnterpriseAssignmentOperationResultState(state)}
	if workspaces.invitation != "" {
		result.InvitationUrl = &workspaces.invitation
	}
	return result, err
}

// Check the recipient in the source transaction, including the role of the open period.
func (s employeeSession) protectTransferRecipient(ctx context.Context, actor, employee string) error {
	if err := s.members.LockTransferRoles(ctx, s.tenant, actor, employee); err != nil {
		return err
	}
	grants, err := s.members.Grants(ctx, s.tenant, []string{employee})
	if err != nil {
		return err
	}
	target := grants[employee]
	if target.Subject == actor {
		return platform.Fail(403, "self_dismissal_forbidden", "Нельзя завершить собственную работу переводом.")
	}
	owner, err := s.repo.Owns(ctx, s.tenant, s.members.Issuer, target.Subject)
	if err != nil {
		return err
	}
	if owner {
		return platform.Fail(403, "owner_protected", "Нельзя завершить работу владельца переводом.")
	}
	facts, err := s.repo.EmploymentFacts(ctx, s.tenant, employee)
	if err != nil {
		return err
	}
	var period settingsDomain.AssignmentAccess
	if facts.Period != "" {
		period, err = s.members.PeriodAccess(ctx, s.tenant, employee, facts, period)
		if err != nil {
			return err
		}
	}
	actorRole, err := s.members.Role(ctx, s.tenant, actor)
	if err != nil {
		return err
	}
	if actorRole == settingsDomain.User && target.Role != settingsDomain.Admin && period.Role != settingsDomain.Admin {
		return s.authorizeDismissal(ctx, app.Dismissal{Tenant: s.tenant, Actor: actor, Employee: employee, Period: facts.Period})
	}
	if !actorRole.CanEndWorkByTransfer(target.Role == settingsDomain.Admin || period.Role == settingsDomain.Admin) {
		return platform.Fail(403, "transfer_forbidden", "Недостаточно прав для завершения работы сотрудника.")
	}
	return nil
}

func (s employeeSession) lockTransferAccess(ctx context.Context, actor, employee string) error {
	if err := s.settings.CheckMutation(); err != nil {
		return err
	}
	if err := s.lockDismissal(ctx, app.Dismissal{Tenant: s.tenant, Employee: employee, Actor: actor}); err != nil {
		return err
	}
	rights, err := (settings.WorkAccess{Membership: s.members, Participation: s.repo}).ForSubject(ctx, s.tenant, actor)
	if err != nil {
		return err
	}
	if len(rights.Sources("dismiss", nil)) == 0 {
		return s.settings.Authorize(ctx, s.tenant, actor, true)
	}
	return nil
}

func (s employeeSession) checkTransferSource(ctx context.Context, t app.Transfer) error {
	facts, err := s.repo.EmploymentFacts(ctx, s.tenant, t.SourceEmployee)
	if err != nil {
		return err
	}
	if t.SourcePeriod != "" {
		return checkPeriod(facts.Period, t.SourcePeriod)
	}
	for _, placement := range facts.Placements {
		if placement.Department == t.SourceDepartment {
			return nil
		}
	}
	items, err := s.repo.Assignments(ctx, s.tenant, t.SourceEmployee, "active")
	if err != nil {
		return err
	}
	if !hasTransferSource(items, t.SourceDepartment) {
		return platform.Fail(409, "source_assignment_missing", "Исходное назначение недоступно для перевода.")
	}
	return nil
}

func (w *assignmentWorkspaces) PrepareTarget(ctx context.Context, actor string, transfer app.Transfer) (app.TransferState, error) {
	src, dst := w.source, w.target
	var person contracts.Employee
	var subject string
	var recordRejection bool
	if err := src.workspace.DB.Within(ctx, src.tenant, func(ctx context.Context) error {
		if err := src.settings.CheckMutation(); err != nil {
			return err
		}
		if !transfer.KeepSource {
			if err := src.lockTransferAccess(ctx, actor, transfer.SourceEmployee); err != nil {
				return err
			}
		}
		var err error
		person, err = src.employees.TransferProfile(ctx, actor, src.tenant, transfer.SourceEmployee)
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
		if transfer.KeepSource {
			_, employee, err := src.members.Membership(ctx, src.tenant, subject)
			if err != nil {
				return err
			}
			if employee != transfer.SourceEmployee {
				return platform.Fail(409, "source_not_connected", "У сотрудника нет действующего подключения к исходному предприятию.")
			}
		}
		if err := src.repo.Lock(ctx, src.tenant, "assignment-op:"+transfer.ID); err != nil {
			return err
		}
		op, found, err := src.repo.AssignmentOperation(ctx, src.tenant, transfer.ID)
		if err != nil {
			return err
		}
		if found && (!op.Transfer.Equal(transfer) || op.Actor != actor || op.Employee != "") {
			return platform.Fail(409, "idempotency_conflict", "Ключ уже использован для другой операции.")
		}
		if op.State == app.TransferStopped && op.RejectionCode == "" {
			return stoppedTransferError(op.TargetPeriodClosed)
		}
		if transfer.SourcePeriod != "" && op.State != app.TransferCompleted && op.RejectionCode == "" {
			if transfer.KeepSource {
				if err := src.repo.Lock(ctx, src.tenant, "assign:"+transfer.SourceEmployee); err != nil {
					return err
				}
			}
			period, err := src.repo.OpenPeriod(ctx, src.tenant, transfer.SourceEmployee)
			if err != nil {
				return err
			}
			if err = checkPeriod(period, transfer.SourcePeriod); err != nil {
				return err
			}
		}
		if !transfer.KeepSource && op.State != app.TransferCompleted && op.RejectionCode == "" {
			if err := src.protectTransferRecipient(ctx, actor, transfer.SourceEmployee); err != nil {
				return err
			}
			if err := src.checkTransferSource(ctx, transfer); err != nil {
				return err
			}
		}
		recordRejection = !transfer.KeepSource && (!found || op.RecordRejection)
		if found {
			return nil
		}
		if !transfer.KeepSource {
			if err := src.repo.ReserveSourcePeriod(ctx, src.tenant, actor, transfer); err != nil {
				return err
			}
		}
		return src.repo.SaveAssignmentOperation(ctx, src.tenant, ecosystemPG.AssignmentOperation{
			Actor: actor, Transfer: transfer, RecordRejection: recordRejection, State: app.TransferAwaitingInvitation,
		})
	}); err != nil {
		return "", err
	}
	var state app.TransferState
	var rejection *platform.Error
	err := dst.workspace.DB.Within(ctx, dst.tenant, func(ctx context.Context) error {
		if _, err := dst.authorizeHire(ctx, actor, transfer.SourcePeriod == ""); err != nil {
			return err
		}
		if err := dst.repo.Lock(ctx, dst.tenant, "assignment-op:"+transfer.ID); err != nil {
			return err
		}
		op, found, err := dst.repo.AssignmentOperation(ctx, dst.tenant, transfer.ID)
		if err != nil {
			return err
		}
		if found && (!op.Transfer.Equal(transfer) || op.Actor != actor) {
			return platform.Fail(409, "idempotency_conflict", "Ключ уже использован для другой операции.")
		}
		if found && op.RejectionCode != "" {
			rejection = &platform.Error{Status: 409, Code: op.RejectionCode, Message: op.RejectionMessage}
			return nil
		}
		if found && op.State == app.TransferStopped {
			return stoppedTransferError(op.TargetPeriodClosed)
		}
		if found && (op.State == app.TransferCompleted || op.State == app.TransferTargetAssigned ||
			(op.State == app.TransferAwaitingAccount && subject == "")) {
			state = op.State
			return nil
		}
		accountKey := subject
		if accountKey == "" {
			accountKey = transfer.SourceEnterprise + ":" + transfer.SourceEmployee
		}
		if err := dst.repo.Lock(ctx, dst.tenant, "assignment-account:"+accountKey); err != nil {
			return err
		}
		prepare := func() error {
			if !found {
				op = ecosystemPG.AssignmentOperation{Actor: actor, Transfer: transfer}
				op.Employee, err = dst.assignmentEmployee(ctx, subject, person)
				if err != nil {
					return err
				}
			}
			if err := dst.repo.Lock(ctx, dst.tenant, "assign:"+op.Employee); err != nil {
				return err
			}
			if op.State == app.TransferAwaitingAccount {
				items, err := dst.repo.Assignments(ctx, dst.tenant, op.Employee, "all")
				if err != nil {
					return err
				}
				// A manager may have withdrawn the entire assignment while the
				// employee was waiting for their first sign-in.
				if hasTargetAssignment(items, "") {
					if err := dst.settings.LinkAssignmentAccount(ctx, dst.tenant, op.Employee, subject, true); err != nil {
						return err
					}
				}
				state, op.State = app.TransferCompleted, app.TransferCompleted
				return dst.repo.SaveAssignmentOperation(ctx, dst.tenant, op)
			}
			grants, err := dst.members.Grants(ctx, dst.tenant, []string{op.Employee})
			if err != nil {
				return err
			}
			if transfer.SourcePeriod != "" {
				current, err := dst.repo.OpenPeriod(ctx, dst.tenant, op.Employee)
				if err != nil {
					return err
				}
				if err = checkPeriod(current, transfer.ExpectedTargetPeriod); err != nil {
					return err
				}
				if err = dst.checkInitial(ctx, actor, op.Employee, initialEmployment{Placements: transfer.Placements}); err != nil {
					return err
				}
			}
			if transfer.TargetDepartment != "" {
				archived, err := dst.repo.DepartmentArchived(ctx, dst.tenant, transfer.TargetDepartment)
				if err != nil {
					return err
				}
				if archived {
					return platform.Fail(409, "department_archived", "Нельзя выбрать архивный отдел.")
				}
				if err := dst.authorizeAssignmentChange(ctx, dst.tenant, actor, op.Employee, []app.EmploymentPlacement{{Department: transfer.TargetDepartment}}, "", nil, false); err != nil {
					return err
				}
			}
			if transfer.KeepSource && grants[op.Employee].Subject == "" {
				card, err := dst.repo.Get(ctx, dst.tenant, op.Employee)
				if err != nil {
					return err
				}
				if card.IdempotencyKey != transfer.ID {
					return platform.Fail(409, "target_card_conflict", "В выбранном предприятии есть отдельная карточка, ожидающая подключения.")
				}
				if err := dst.settings.LinkAssignmentAccount(ctx, dst.tenant, op.Employee, subject, false); err != nil {
					return err
				}
			}
			if transfer.KeepSource {
				_, employee, err := dst.members.Membership(ctx, dst.tenant, subject)
				if err != nil {
					return err
				}
				if employee != op.Employee {
					return platform.Fail(409, "target_account_changed", "Карточка связана с другим аккаунтом.")
				}
			}
			switch {
			case transfer.KeepSource || grants[op.Employee].Subject == subject:
				if transfer.SourcePeriod == "" {
					items, err := dst.repo.Assignments(ctx, dst.tenant, op.Employee, "active")
					if err != nil {
						return err
					}
					if hasTargetAssignment(items, transfer.TargetDepartment) {
						return platform.Fail(409, "assignment_exists", "У сотрудника уже есть выбранное назначение.")
					}
				}
				if err := dst.repo.Assign(ctx, dst.tenant, op.Employee, transfer.TargetDepartment, true); err != nil {
					return err
				}
				if transfer.SourcePeriod != "" {
					period, err := dst.applyTransferPlacements(ctx, op.Employee, transfer)
					if err != nil {
						return err
					}
					op.TargetPeriod = period
				} else if !transfer.KeepSource {
					period, err := dst.repo.StartTransferredEmployment(ctx, dst.tenant, op.Employee, transfer.TargetDepartment)
					if err != nil {
						return err
					}
					op.TargetPeriod = period
					if err := dst.members.StartUserPeriod(ctx, dst.tenant, period, op.Employee); err != nil {
						return err
					}
				} else {
					period, err := dst.repo.OpenPeriod(ctx, dst.tenant, op.Employee)
					if err != nil {
						return err
					}
					if period == "" {
						period, err = dst.repo.StartEmployment(ctx, dst.tenant, op.Employee)
						if err != nil {
							return err
						}
						if err := dst.members.StartUserPeriod(ctx, dst.tenant, period, op.Employee); err != nil {
							return err
						}
					}
					op.TargetPeriod = period
					if transfer.TargetDepartment != "" {
						if err := dst.repo.AddRehireDepartment(ctx, dst.tenant, period, transfer.TargetDepartment); err != nil {
							return err
						}
					}
				}

				state = app.TransferTargetAssigned
				if transfer.KeepSource {
					state = app.TransferCompleted
				}
			case grants[op.Employee].Subject == "":
				w.invitation, err = dst.settings.ExistingEmployeeInvitation(ctx, dst.tenant, op.Employee)
				if err != nil {
					return err
				}
				if w.invitation == "" {
					return platform.Fail(409, "invitation_inactive", "Приглашение больше не действует.")
				}
				state = app.TransferAwaitingInvitation
			default:
				return platform.Fail(409, "target_account_changed", "Карточка связана с другим аккаунтом.")
			}
			op.State = state
			return dst.repo.SaveAssignmentOperation(ctx, dst.tenant, op)
		}
		if !recordRejection || found {
			return prepare()
		}
		// Keep the operation lock while undoing any partial target writes.
		q := dst.workspace.DB.Q(ctx)
		if _, err := q.Exec(ctx, "SAVEPOINT prepare_transfer"); err != nil {
			return err
		}
		err = prepare()
		var failure *platform.Error
		if !errors.As(err, &failure) || failure.Status != 409 || failure.Code == "idempotency_conflict" {
			return err
		}
		if _, err = q.Exec(ctx, "ROLLBACK TO SAVEPOINT prepare_transfer"); err != nil {
			return err
		}
		rejection = failure
		return dst.repo.SaveAssignmentOperation(ctx, dst.tenant, ecosystemPG.AssignmentOperation{Actor: actor, Transfer: transfer, State: app.TransferStopped, RejectionCode: failure.Code, RejectionMessage: failure.Message})

	})
	if err == nil && rejection != nil {
		err = src.workspace.DB.Within(ctx, src.tenant, func(ctx context.Context) error {
			if err := src.repo.Lock(ctx, src.tenant, "assignment-op:"+transfer.ID); err != nil {
				return err
			}
			if err := src.repo.StopSourceEmploymentOperation(ctx, src.tenant, transfer.ID); err != nil {
				return err
			}
			return src.repo.SaveAssignmentOperation(ctx, src.tenant, ecosystemPG.AssignmentOperation{Actor: actor, Transfer: transfer, State: app.TransferStopped, RejectionCode: rejection.Code, RejectionMessage: rejection.Message})
		})
		if err == nil {
			return "", rejection
		}
	}
	if err == nil && transfer.KeepSource && transfer.SourcePeriod != "" && state == app.TransferCompleted {
		err = src.workspace.DB.Within(ctx, src.tenant, func(ctx context.Context) error {
			return src.repo.SaveAssignmentOperation(ctx, src.tenant, ecosystemPG.AssignmentOperation{Actor: actor, Transfer: transfer, State: state})
		})
	}
	return state, err
}

func (s employeeSession) assignmentEmployee(ctx context.Context, subject string, person contracts.Employee) (string, error) {
	employee, err := s.members.EmployeeForIdentity(ctx, s.tenant, s.members.Issuer, subject)
	if err != nil {
		return "", err
	}
	if employee == "" {
		return s.employees.CreateForAssignment(ctx, s.tenant, subject, person)
	}
	_, _, err = s.members.Membership(ctx, s.tenant, subject)
	if err == nil {
		return employee, nil
	}
	var failure *platform.Error
	if !errors.As(err, &failure) || failure.Code != "enterprise_forbidden" {
		return "", err
	}
	history, err := s.repo.HasEmploymentHistory(ctx, s.tenant, employee)
	if err != nil {
		return "", err
	}
	open, err := s.repo.OpenPeriod(ctx, s.tenant, employee)
	if err != nil {
		return "", err
	}
	if !history || open != "" {
		return "", platform.Fail(409, "target_account_changed", "Подключение в целевом предприятии изменилось.")
	}
	if err := s.members.RestoreUserMembership(ctx, s.tenant, employee, true); err != nil {
		return "", err
	}
	return employee, nil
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
	return w.completeSource(ctx, actor, transfer, nil)
}

func (w *assignmentWorkspaces) completeSource(ctx context.Context, actor string, transfer app.Transfer, command *app.ContinueTransfer) error {
	src, dst := w.source, w.target
	var stopped, targetClosed bool
	var denied error
	err := dst.workspace.DB.Within(ctx, dst.tenant, func(targetCtx context.Context) error {
		if err := dst.repo.Lock(targetCtx, dst.tenant, "assignment-op:"+transfer.ID); err != nil {
			return err
		}
		target, found, err := dst.repo.AssignmentOperation(targetCtx, dst.tenant, transfer.ID)
		if err != nil {
			return err
		}
		if !found || !target.Transfer.Equal(transfer) || target.Actor != actor || target.Employee == "" {
			return platform.Fail(409, "idempotency_conflict", "Ключ уже использован для другой операции.")
		}
		if target.State == app.TransferCompleted && command == nil {
			return nil
		}
		if target.State == app.TransferStopped {
			return stoppedTransferError(target.TargetPeriodClosed)
		}
		if target.State != app.TransferTargetAssigned && target.State != app.TransferCompleted {
			return platform.Fail(409, "transfer_pending", "Перевод ожидает оформления в целевом предприятии.")
		}
		// A closed target must stop even a transfer awaiting a human decision.
		// Lock the exact period until the source transaction has committed.
		open, err := dst.repo.LockTransferTargetPeriod(targetCtx, dst.tenant, target)
		if err != nil {
			return err
		}
		if open && command == nil {
			// Skipping PrepareTarget must not bypass the archive guard.
			if err := dst.settings.CheckMutation(); err != nil {
				return err
			}
		}
		if open && command == nil && target.ManualOnly {
			return platform.Fail(409, "transfer_manual_only", "Продолжите перевод из карточки сотрудника.")
		}
		outcome := app.TransferCompleted
		err = src.workspace.DB.Within(ctx, src.tenant, func(ctx context.Context) error {
			if command == nil && open {
				if err := src.lockTransferAccess(ctx, actor, transfer.SourceEmployee); err != nil {
					return err
				}
			} else if command != nil {
				replay, err := src.checkContinue(ctx, *command, transfer)
				if err != nil {
					return err
				}
				if replay {
					return nil
				}
				if target.State == app.TransferCompleted {
					return platform.Fail(409, "operation_changed", "Состояние перевода изменилось.")
				}
			}
			if err := src.repo.Lock(ctx, src.tenant, "assign:"+transfer.SourceEmployee); err != nil {
				return err
			}
			op, found, err := src.repo.AssignmentOperation(ctx, src.tenant, transfer.ID)
			if err != nil {
				return err
			}
			if !found || !op.Transfer.Equal(transfer) || op.Actor != actor {
				return platform.Fail(409, "idempotency_conflict", "Ключ уже использован для другой операции.")
			}
			if op.State == app.TransferCompleted {
				return nil
			}
			if op.State == app.TransferStopped {
				outcome, targetClosed = op.State, op.TargetPeriodClosed
				return nil
			}
			if !open {
				if err := src.repo.StopSourceEmploymentOperation(ctx, src.tenant, transfer.ID); err != nil {
					return err
				}
				outcome, targetClosed = app.TransferStopped, true
				op.State, op.TargetPeriodClosed = outcome, true
				return src.repo.SaveAssignmentOperation(ctx, src.tenant, op)
			}
			if command == nil {
				if err := src.protectTransferRecipient(ctx, actor, transfer.SourceEmployee); err != nil {
					return err
				}
			}
			if err := src.checkTransferSource(ctx, transfer); err != nil {
				return err
			}
			executor := actor
			if command != nil {
				executor = command.Executor
			}
			closed, err := src.repo.EndTransferredEmployment(ctx, src.tenant, actor, executor, transfer)
			if err != nil {
				return err
			}
			department := transfer.SourceDepartment
			if closed {
				department = ""
				if err := src.members.RevokeAssignmentAccess(ctx, src.tenant, transfer.SourceEmployee); err != nil {
					return err
				}
			}
			if err := src.repo.Assign(ctx, src.tenant, transfer.SourceEmployee, department, false); err != nil {
				return err
			}
			if command != nil {
				if err := src.repo.SaveContinueCommand(ctx, src.tenant, transfer.ID, *command); err != nil {
					return err
				}
			}
			op.State = app.TransferCompleted
			return src.repo.SaveAssignmentOperation(ctx, src.tenant, op)
		})
		// Persist the latch under the same target lock. An unauthorised
		// manual caller must never change the initiator's retry policy.
		var failure *platform.Error
		if command == nil && errors.As(err, &failure) && failure.Status == 403 {
			denied = err
			return dst.repo.RequireTransferDecision(targetCtx, dst.tenant, transfer.ID)
		}
		if err != nil {
			return err
		}
		stopped = outcome == app.TransferStopped
		target.State, target.TargetPeriodClosed = outcome, targetClosed
		return dst.repo.SaveAssignmentOperation(targetCtx, dst.tenant, target)
	})
	if err == nil && denied != nil {
		return denied
	}
	if err == nil && stopped {
		return stoppedTransferError(targetClosed)
	}
	return err
}

func stoppedTransferError(targetClosed bool) error {
	if !targetClosed {
		return platform.Fail(409, "source_period_changed", "Перевод прекращён. Исходный период завершён отдельно. Работа в целевом предприятии сохранена.")
	}
	return platform.Fail(409, "target_period_closed", "Перевод прекращён. Период работы в целевом предприятии завершён.")
}

// A committed source result can be delivered after the initiator loses access.
// This path only acknowledges matching records; it never changes assignments.
func deliverCompletedTransfer(ctx context.Context, source employeeSession, target ecosystemPG.WorkspaceEmployees, tenant string, pending ecosystemPG.AssignmentOperation) (bool, error) {
	t := pending.Transfer
	if t.KeepSource || t.TargetEnterprise != tenant || t.SourceEnterprise == tenant {
		return false, nil
	}
	var outcome app.TransferState
	var targetClosed bool
	err := source.workspace.DB.Within(ctx, source.tenant, func(ctx context.Context) error {
		op, found, err := source.repo.AssignmentOperation(ctx, source.tenant, t.ID)
		if err != nil || !found || op.Employee != "" || op.Actor != pending.Actor || !op.Transfer.Equal(t) {
			return err
		}
		if op.State == app.TransferCompleted || op.State == app.TransferStopped {
			outcome, targetClosed = op.State, op.TargetPeriodClosed
			return nil
		}
		if pending.State != app.TransferTargetAssigned {
			return nil
		}
		stopped, err := source.repo.StopSeparatelyClosedTransfer(ctx, source.tenant, op)
		if err != nil || !stopped {
			return err
		}
		outcome, op.State = app.TransferStopped, app.TransferStopped
		return source.repo.SaveAssignmentOperation(ctx, source.tenant, op)
	})
	if err != nil || outcome == "" {
		return false, err
	}
	err = target.DB.Within(ctx, tenant, func(ctx context.Context) error {
		if err := target.Lock(ctx, tenant, "assignment-op:"+t.ID); err != nil {
			return err
		}
		op, found, err := target.AssignmentOperation(ctx, tenant, t.ID)
		if err != nil || !found || op.State != app.TransferTargetAssigned || op.Employee == "" || op.Actor != pending.Actor || !op.Transfer.Equal(t) {
			return err
		}
		op.State, op.TargetPeriodClosed = outcome, targetClosed
		return target.SaveAssignmentOperation(ctx, tenant, op)
	})
	return true, err
}

func (h employeeWorkspaceHTTP) resumeAssignmentOperations(ctx context.Context, target employeeSession) {
	tenant, repo := target.tenant, target.repo
	h.publishTransferSignals(ctx, target)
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
		delivered, deliveryErr := deliverCompletedTransfer(ctx, source, repo, tenant, op)
		if deliveryErr == nil && !delivered {
			if op.State == app.TransferTargetAssigned && !op.Transfer.KeepSource {
				// B has a receipt. Do not prepare it or require hire rights again.
				spaces := assignmentWorkspaces{source: source, target: target}
				_ = spaces.CompleteSource(ctx, op.Actor, op.Transfer)
			} else {
				_, _ = h.advanceAssignmentOperation(ctx, source, op.Actor, op.Transfer)
			}
		}
		source.workspace.DB.Pool.Close()
	}
}

func (h employeeWorkspaceHTTP) linkAssignmentsAfterAcceptance(ctx context.Context, source employeeSession) {
	ctx, cancel := context.WithTimeout(ctx, 4*time.Second)
	defer cancel()
	var links []ecosystemPG.AssignmentOperation
	if err := source.workspace.DB.Within(ctx, source.tenant, func(ctx context.Context) error {
		_, employee, err := source.members.Membership(ctx, source.tenant, source.actor.Subject)
		if err != nil || employee == "" {
			return err
		}
		links, err = source.repo.AssignmentLinks(ctx, source.tenant, employee)
		return err
	}); err != nil {
		return
	}
	for _, link := range links {
		if ctx.Err() != nil {
			return
		}
		if link.Employee != "" {
			continue
		}
		target, err := h.session(ctx, link.Transfer.TargetEnterprise)
		if err != nil {
			continue
		}
		var waiting bool
		_ = target.workspace.DB.Within(ctx, target.tenant, func(ctx context.Context) error {
			op, found, err := target.repo.AssignmentOperation(ctx, target.tenant, link.Transfer.ID)
			waiting = found && op.State == app.TransferAwaitingAccount
			return err
		})
		target.workspace.DB.Pool.Close()
		if waiting {
			// A temporary failure leaves the target operation for the publisher.
			_, _ = h.advanceAssignmentOperation(ctx, source, link.Actor, link.Transfer)
		}
	}
}

// Commit the destination wake-up before acknowledging the outbox message.
// Duplicate delivery can only move a deadline forward, never clear manual_only.
func (h employeeWorkspaceHTTP) publishTransferSignals(ctx context.Context, src employeeSession) {
	var signals []ecosystemPG.TransferSignal
	if err := src.workspace.DB.Within(ctx, src.tenant, func(tx context.Context) error {
		var err error
		signals, err = src.repo.TransferSignals(tx, src.tenant)
		return err
	}); err != nil {
		return
	}
	for _, signal := range signals {
		if ctx.Err() != nil {
			return
		}
		dst := src
		if signal.Destination != src.tenant {
			var err error
			dst, err = h.session(ctx, signal.Destination)
			if err != nil {
				continue
			}
		}
		err := dst.workspace.DB.Within(ctx, dst.tenant, func(tx context.Context) error {
			return dst.repo.WakeTransfer(tx, dst.tenant, src.tenant, signal)
		})
		if signal.Destination != src.tenant {
			dst.workspace.DB.Pool.Close()
		}
		if err == nil {
			_ = src.workspace.DB.Within(ctx, src.tenant, func(tx context.Context) error {
				return src.repo.AckTransferSignal(tx, src.tenant, signal)
			})
		}
	}
}
