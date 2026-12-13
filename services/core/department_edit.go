package main

import (
	"context"
	"neiroot/internal/platform"
	"neiroot/internal/platform/storage"
	eco "neiroot/services/core/internal/modules/ecosystem/adapters/outbound"
	app "neiroot/services/core/internal/modules/ecosystem/application"
	settings "neiroot/services/core/internal/modules/settings/adapters/outbound"
	access "neiroot/services/core/internal/modules/settings/application"
	"neiroot/services/core/internal/modules/settings/domain"
)

type departmentEditor struct {
	db      *storage.DB
	issuer  string
	command app.CatalogCommand
}

func departmentEditAccess(db *storage.DB, issuer string, command app.CatalogCommand) app.CatalogAccess {
	return departmentEditor{db, issuer, command}
}

func (c departmentEditor) Authorize(ctx context.Context, tenant, subject string, _ bool) error {
	repo := eco.WorkspaceEmployees{Repository: eco.Repository{DB: c.db}}
	owner, err := repo.Owns(ctx, tenant, c.issuer, subject)
	if err != nil || owner {
		return err
	}
	// The catalog already holds the workspace catalog lock, which stabilizes the
	// tree. Keep concurrent changes to the actor's access ordered with this write.
	if err := repo.LockEmploymentFacts(ctx); err != nil {
		return err
	}
	members := settings.WorkspaceRepository{Repository: settings.Repository{DB: c.db}, Issuer: c.issuer, IsOwner: repo.Owns}
	if err := members.LockWorkAccess(ctx); err != nil {
		return err
	}
	rights, err := (access.WorkAccess{Membership: members, Participation: repo}).ForSubject(ctx, tenant, subject)
	if err != nil {
		return err
	}
	if c.command.Action == "archive" || c.command.Action == "restore" {
		role, employee, err := members.Membership(ctx, tenant, subject)
		if err != nil {
			return err
		}
		if role != domain.Admin || rights.Suspended {
			return platform.Fail(403, "forbidden", "Архивом отделов управляет владелец или администратор предприятия.")
		}
		// Pre-cutover memberships have no period history. Once a period exists,
		// its active role is required as well as a non-revoked membership.
		hasHistory, err := repo.HasEmploymentHistory(ctx, tenant, employee)
		if err != nil {
			return err
		}
		if hasHistory && (!rights.PeriodOpen || rights.Role != domain.Admin) {
			return platform.Fail(403, "forbidden", "Нет действующих полномочий администратора.")
		}
		if c.command.Action == "restore" {
			issuer, ownerSubject, err := repo.OwnerIdentity(ctx, tenant)
			if err != nil {
				return err
			}
			ownerEmployee, err := members.EmployeeForIdentity(ctx, tenant, issuer, ownerSubject)
			if err != nil {
				return err
			}
			if ownerEmployee != "" {
				changes, err := repo.RestoresOwnerWithoutPosition(ctx, tenant, c.command.ID, ownerEmployee)
				if err != nil {
					return err
				}
				if changes {
					return platform.Fail(403, "owner_assignment_protected", "Восстановление с изменением должности владельца доступно только владельцу.")
				}
			}
		}
		return nil
	}
	if c.command.Action == "move" {
		source, err := repo.ActiveDepartmentPath(ctx, tenant, c.command.ID)
		if err != nil {
			return err
		}
		var destination []string
		if c.command.Input.ParentID != nil {
			destination, err = repo.ActiveDepartmentPath(ctx, tenant, *c.command.Input.ParentID)
			if err != nil {
				return err
			}
		}
		if !rights.CanMoveDepartment(source, destination) {
			return platform.Fail(403, "forbidden", "Нет права перемещать отдел между выбранными местами.")
		}
		return nil
	}
	var path []string
	target := c.command.Input.ParentID
	if c.command.Action == "update" {
		target = &c.command.ID
	}
	if target != nil {
		path, err = repo.ActiveDepartmentPath(ctx, tenant, *target)
		if err != nil {
			return err
		}
	}
	// Renaming changes the entry in its actual parent's list of children.
	if c.command.Action == "update" {
		path = path[:len(path)-1]
	}
	if len(rights.Sources("edit_departments", path)) == 0 {
		return platform.Fail(403, "forbidden", "Недостаточно полномочий для этого действия в выбранной ветви.")
	}
	return nil
}
