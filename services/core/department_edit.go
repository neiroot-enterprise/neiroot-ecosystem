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

func departmentEditAccess(db *storage.DB, issuer string, command app.CatalogCommand) app.DepartmentCatalogAccess {
	return departmentEditor{db, issuer, command}
}

func (c departmentEditor) Authorize(ctx context.Context, tenant, subject string, write bool) error {
	repo := eco.WorkspaceEmployees{Repository: eco.Repository{DB: c.db}}
	owner, err := repo.Owns(ctx, tenant, c.issuer, subject)
	if err != nil || (owner && c.command.Restore == nil) {
		return err
	}
	members := settings.WorkspaceRepository{Repository: settings.Repository{DB: c.db}, Issuer: c.issuer, OpenPeriod: repo.OpenPeriod, IsOwner: repo.Owns}
	if !write && c.command.Kind == "positions" {
		rights, err := (access.WorkAccess{Membership: members, Participation: repo}).ForSubject(ctx, tenant, subject)
		if err != nil {
			return err
		}
		if rights.PeriodOpen && !rights.Suspended {
			if rights.Role == domain.Admin {
				return nil
			}
			if c.command.Action == "list" && (c.command.Status == "" || c.command.Status == "active") {
				for _, b := range rights.Bases {
					if b.Permission == "assign_enterprise" || b.Permission == "hire" || b.Permission == "assign_branch" && b.Department != "" {
						return nil
					}
				}
			}
		}
		return platform.Fail(403, "forbidden", "Нет доступа к справочнику должностей.")
	}
	if !write {
		_, employee, err := members.Membership(ctx, tenant, subject)
		if err != nil {
			return err
		}
		period, err := repo.OpenPeriod(ctx, tenant, employee)
		if err != nil || period != "" {
			return err
		}
		hasHistory, err := repo.HasEmploymentHistory(ctx, tenant, employee)
		if err == nil && hasHistory {
			return app.ErrWorkspaceNotFound
		}
		return err
	}
	// The catalog already holds the workspace catalog lock, which stabilizes the
	// tree. Keep concurrent changes to the actor's access ordered with this write.
	if err := repo.LockEmploymentFacts(ctx); err != nil {
		return err
	}

	if err := members.LockWorkAccess(ctx); err != nil {
		return err
	}
	if c.command.Restore != nil {
		if err := repo.LockRestoreMembers(ctx); err != nil {
			return err
		}
	}
	if owner {
		return nil
	}
	rights, err := (access.WorkAccess{Membership: members, Participation: repo}).ForSubject(ctx, tenant, subject)
	if err != nil {
		return err
	}
	if c.command.Kind == "positions" || c.command.Action == "archive" || c.command.Action == "restore" || c.command.Action == "restore-preview" {
		role, employee, err := members.Membership(ctx, tenant, subject)
		if err != nil {
			return err
		}
		if role != domain.Admin || rights.Suspended {
			return platform.Fail(403, "forbidden", "Действие доступно владельцу или администратору предприятия.")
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

func (c departmentEditor) RestorePreview(ctx context.Context, tenant, subject, department string) (app.DepartmentRestorePreview, error) {
	_, preview, err := c.restoreState(ctx, tenant, subject, department)
	return preview, err
}

func (c departmentEditor) restoreState(ctx context.Context, tenant, subject, department string) ([]app.RestoreBranchRow, app.DepartmentRestorePreview, error) {
	repo := eco.WorkspaceEmployees{Repository: eco.Repository{DB: c.db}}
	issuer, ownerSubject, err := repo.OwnerIdentity(ctx, tenant)
	if err != nil {
		return nil, app.DepartmentRestorePreview{}, err
	}
	members := settings.WorkspaceRepository{Repository: settings.Repository{DB: c.db}}
	employee, err := members.EmployeeForIdentity(ctx, tenant, issuer, ownerSubject)
	if err != nil {
		return nil, app.DepartmentRestorePreview{}, err
	}
	rows, err := repo.RestoreBranch(ctx, tenant, department)
	if err != nil {
		return nil, app.DepartmentRestorePreview{}, err
	}
	return rows, app.PreviewDepartmentRestore(rows, issuer == c.issuer && ownerSubject == subject, employee), nil
}

func (c departmentEditor) ApplyRestore(ctx context.Context, tenant, subject, department string, choice app.RestoreChoice) error {
	rows, preview, err := c.restoreState(ctx, tenant, subject, department)
	if err != nil {
		return err
	}
	if err = preview.CheckChoice(choice); err != nil {
		return err
	}
	repo := eco.WorkspaceEmployees{Repository: eco.Repository{DB: c.db}}
	return repo.SaveRestoredAssignments(ctx, tenant, app.PlanRestoredAssignments(rows, choice.Mode))
}

func (c departmentEditor) SuspendDepartmentAssignments(ctx context.Context, tenant, department string) error {
	repo := eco.WorkspaceEmployees{Repository: eco.Repository{DB: c.db}}
	return repo.SuspendDepartmentAssignments(ctx, tenant, department)
}
