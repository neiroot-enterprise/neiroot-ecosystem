package main

import (
	"context"

	"neiroot/internal/contracts"
	"neiroot/internal/platform"
)

func (s employeeSession) readEmployee(ctx context.Context) (contracts.Employee, error) {
	var item contracts.Employee
	err := s.workspace.DB.Within(ctx, s.tenant, func(ctx context.Context) error {
		var err error
		item, err = s.employees.Get(ctx, s.actor.Subject, s.tenant, s.employee)
		if err != nil || item.AccessState != "pending" {
			return err
		}
		awaitsSource, err := s.repo.AwaitsSourceAccount(ctx, s.tenant, s.employee)
		if awaitsSource {
			item.InvitationState = "awaiting_source"
		}
		return err
	})
	return item, err
}

func (s employeeSession) reissueEmployeeInvitation(ctx context.Context) error {
	return s.workspace.DB.Within(ctx, s.tenant, func(ctx context.Context) error {
		if err := s.settings.Authorize(ctx, s.tenant, s.actor.Subject, true); err != nil {
			return err
		}
		awaitsSource, err := s.repo.AwaitsSourceAccount(ctx, s.tenant, s.employee)
		if err != nil {
			return err
		}
		if awaitsSource {
			return platform.Fail(409, "source_invitation_required", "Сотрудник подключится по приглашению из исходной карточки.")
		}
		_, err = s.settings.Reissue(ctx, s.actor, s.tenant, s.employee)
		return err
	})
}
