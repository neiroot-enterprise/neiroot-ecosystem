package main

import (
	"context"
	"net/http"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"neiroot/internal/contracts"
	"neiroot/internal/platform"
	pg "neiroot/services/core/internal/modules/ecosystem/adapters/outbound"
	app "neiroot/services/core/internal/modules/ecosystem/application"
)

func missingTransfer() error {
	return platform.Fail(404, "operation_not_found", "Операция не найдена.")
}

func (h employeeWorkspaceHTTP) readTransfers(_ http.ResponseWriter, r *http.Request, s employeeSession) (any, error) {
	ctx := r.Context()
	if raw := chi.URLParam(r, "operationId"); raw != "" {
		id, err := uuid.Parse(raw)
		if err != nil {
			return nil, missingTransfer()
		}
		return h.transferView(ctx, s, id.String())
	}
	limit, offset, err := platform.Pagination(r)
	if err != nil {
		return nil, err
	}
	var ids []string
	err = s.workspace.DB.Within(ctx, s.tenant, func(ctx context.Context) error {
		if _, _, err := s.members.Membership(ctx, s.tenant, s.actor.Subject); err != nil {
			return err
		}
		var err error
		ids, err = s.repo.PendingTransferIDs(ctx, s.tenant)
		return err
	})
	if err != nil {
		return nil, err
	}
	page := contracts.WorkOperationPage{Items: []contracts.WorkOperation{}, Limit: limit, Offset: offset}
	for _, id := range ids {
		item, err := h.transferView(ctx, s, id)
		if deniedTransfer(err) {
			continue
		}
		if err != nil {
			return nil, err
		}
		if item.State != "pending" && item.State != "target_assigned" && item.State != "awaiting_reconciliation" {
			continue
		}
		if page.Total >= offset && len(page.Items) < limit {
			page.Items = append(page.Items, item)
		}
		page.Total++
	}
	page.CategoryTotal = page.Total
	return page, nil
}

func operationPlace(tenant, employee, period, state string) contracts.WorkOperationPlace {
	id := uuid.MustParse(employee)
	out := contracts.WorkOperationPlace{EnterpriseId: uuid.MustParse(tenant), EmployeeId: &id, State: &state}
	if period != "" {
		p := uuid.MustParse(period)
		out.PeriodId = &p
	}
	return out
}

func (h employeeWorkspaceHTTP) transferView(ctx context.Context, s employeeSession, id string) (contracts.WorkOperation, error) {
	result := contracts.WorkOperation{OperationId: uuid.MustParse(id), Version: 1, Kind: "transfer", State: "pending", AllowedActions: []string{}}
	var source pg.AssignmentOperation
	var canEnd bool
	var places []contracts.WorkOperationPlace
	actor := s.actor.Subject
	err := s.workspace.DB.Within(ctx, s.tenant, func(ctx context.Context) error {
		if _, _, err := s.members.Membership(ctx, s.tenant, actor); err != nil {
			return err
		}
		var found bool
		var err error
		source, found, err = s.repo.AssignmentOperation(ctx, s.tenant, id)
		if err != nil {
			return err
		}
		t := source.Transfer
		if found && t.TargetEnterprise == s.tenant && source.Employee != "" {
			if _, err = s.authorizeHire(ctx, actor, false); err != nil {
				if deniedTransfer(err) {
					return missingTransfer()
				}
				return err
			}
			if t.KeepSource {
				result.Kind = "add"
			}
			result.State = contracts.WorkOperationState(source.State)
			if !result.State.Valid() {
				return missingTransfer()
			}
			if source.State == app.TransferCompleted || source.State == app.TransferStopped {
				result.Version = 2
			}
			places = append(places, operationPlace(s.tenant, source.Employee, source.TargetPeriod, string(result.State)))
			return nil
		}
		if !found || t.SourceEnterprise != s.tenant || source.Employee != "" {
			return missingTransfer()
		}
		period := t.SourcePeriod
		if t.KeepSource {
			if actor != source.Actor || period == "" {
				return missingTransfer()
			}
			result.Kind = "add"
			if source.State == app.TransferCompleted {
				result.State = "completed"
				result.Version = 2
			}
		} else {
			var state string
			period, result.Version, state, err = s.repo.TransferHistory(ctx, s.tenant, t)
			if err != nil {
				return err
			}
			result.State = contracts.WorkOperationState(state)
			err = s.authorizeDismissal(ctx, app.Dismissal{Tenant: s.tenant, Actor: actor, Employee: t.SourceEmployee, Period: period})
			if err != nil {
				if deniedTransfer(err) {
					return missingTransfer()
				}
				return err
			}
			canEnd = state == "pending"
		}
		if source.RejectionCode != "" && source.Actor == actor {
			result.Reason = &source.RejectionCode
		}
		places = append(places, operationPlace(s.tenant, t.SourceEmployee, period, string(result.State)))
		return nil
	})
	if err != nil {
		return result, err
	}
	result.Places = &places
	t := source.Transfer
	if t.TargetEnterprise == s.tenant {
		return result, nil
	}
	if result.State == "pending" {
		result.State = "awaiting_reconciliation"
	}
	// Neither the target identifier nor its employee is exposed without access.
	dst, err := h.session(ctx, t.TargetEnterprise)
	if err != nil {
		return result, nil
	}
	defer dst.workspace.DB.Pool.Close()
	var peer pg.AssignmentOperation
	var visible bool
	err = dst.workspace.DB.Within(ctx, dst.tenant, func(ctx context.Context) error {
		item, found, err := dst.repo.AssignmentOperation(ctx, dst.tenant, id)
		if err != nil || !found {
			return err
		}
		if !item.Transfer.Equal(t) || item.Actor != source.Actor {
			return missingTransfer()
		}
		peer = item
		if item.Employee == "" {
			return nil
		}
		if _, err := dst.employees.Get(ctx, actor, dst.tenant, item.Employee); err != nil {
			if deniedTransfer(err) {
				return nil
			}
			return err
		}
		visible = !dst.workspace.Archived
		if visible && item.TargetPeriod != "" {
			err := dst.authorizeDismissal(ctx, app.Dismissal{Tenant: dst.tenant, Actor: actor, Employee: item.Employee, Period: item.TargetPeriod})
			if err == nil {
				restrictions, err := dst.members.Restrictions(ctx, dst.tenant, item.Employee)
				if err != nil {
					return err
				}
				if restrictions[item.TargetPeriod].Suspended() {
					yes := true
					result.WorkAccessSuspended = &yes
				}
			} else if !deniedTransfer(err) {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return result, nil
	}
	if peer.RejectionCode != "" && result.State == "awaiting_reconciliation" {
		result.State = "stopped"
	}
	if visible {
		places = append(places, operationPlace(dst.tenant, peer.Employee, peer.TargetPeriod, string(peer.State)))
	}
	if canEnd && peer.State == app.TransferTargetAssigned {
		result.State = "target_assigned"
		result.AllowedActions = []string{"continue"}
	}
	if t.KeepSource && peer.State == app.TransferCompleted {
		result.State = "completed"
		result.Version = 2
	}
	return result, nil
}
