package main

import (
	"context"
	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"neiroot/internal/contracts"
	"neiroot/internal/platform"
	settings "neiroot/services/core/internal/modules/settings/application"
	domain "neiroot/services/core/internal/modules/settings/domain"
	"net/http"
)

func policyAction(kind string) employeeAction {
	return func(w http.ResponseWriter, r *http.Request, s employeeSession) (any, error) {
		objectKind := kind
		id := chi.URLParam(r, "objectId")
		var preview *contracts.WorkPreviewInput
		if r.Method == http.MethodPost {
			preview = &contracts.WorkPreviewInput{}
			if err := platform.Decode(w, r, preview); err != nil {
				return nil, err
			}
			if preview.Placement != nil {
				return s.previewAssignment(r.Context(), *preview)
			}
			if preview.Permissions == nil || preview.EmployeeId != nil || preview.Placement != nil || (preview.DepartmentId == nil) == (preview.PositionId == nil) {
				return nil, platform.Fail(422, "invalid_preview", "Выберите отдел или должность и укажите набор полномочий.")
			}
			if preview.DepartmentId != nil {
				objectKind = "department"
				id = preview.DepartmentId.String()
			} else {
				objectKind = "position"
				id = preview.PositionId.String()
			}
		}
		if _, err := uuid.Parse(id); err != nil {
			return nil, platform.Fail(404, "object_not_found", "Объект не найден.")
		}
		var change *contracts.WorkPermissionChange
		if r.Method == http.MethodPut {
			change = &contracts.WorkPermissionChange{}
			if err := platform.Decode(w, r, change); err != nil {
				return nil, err
			}
		}
		var result any
		err := s.workspace.DB.Within(r.Context(), s.tenant, func(ctx context.Context) error {
			if err := s.repo.CatalogLock(ctx, s.tenant, "", change != nil); err != nil {
				return err
			}
			if err := s.repo.LockEmploymentFacts(ctx); err != nil {
				return err
			}
			if err := s.members.LockWorkAccess(ctx); err != nil {
				return err
			}
			role, employee, err := s.members.Membership(ctx, s.tenant, s.actor.Subject)
			if err != nil {
				return err
			}
			if role != domain.Owner {
				if role != domain.Admin || s.workspace.Archived {
					return platform.Fail(403, "forbidden", "Редактор доступен владельцу и администратору.")
				}
				history, err := s.repo.HasEmploymentHistory(ctx, s.tenant, employee)
				if err != nil {
					return err
				}
				if history {
					rights, err := (settings.WorkAccess{Membership: s.members, Participation: s.repo}).ForSubject(ctx, s.tenant, s.actor.Subject)
					if err != nil {
						return err
					}
					if !rights.PeriodOpen || rights.Suspended || rights.Role != domain.Admin {
						return platform.Fail(403, "forbidden", "Нет действующих полномочий администратора.")
					}
				}
			}
			if change != nil || preview != nil {
				if err := s.settings.CheckMutation(); err != nil {
					return err
				}
			}
			editor := settings.PolicyEditor{Store: s.members, Assignments: s.repo.PolicyAssignments, Commands: &s.repo.Repository}
			if preview != nil {
				result, err = editor.Preview(ctx, s.tenant, objectKind, id, *preview.Permissions)
				return err
			}
			result, err = editor.Execute(ctx, s.tenant, s.actor.Subject, objectKind, id, r.Header.Get("Idempotency-Key"), change)
			return err
		})
		return result, err
	}
}

func employeePermissions(_ http.ResponseWriter, r *http.Request, s employeeSession) (any, error) {
	var result []contracts.WorkRight
	err := s.workspace.DB.Within(r.Context(), s.tenant, func(ctx context.Context) error {
		if err := s.repo.CatalogLock(ctx, s.tenant, "", false); err != nil {
			return err
		}
		if err := s.repo.LockEmploymentFacts(ctx); err != nil {
			return err
		}
		if err := s.members.LockWorkAccess(ctx); err != nil {
			return err
		}
		role, self, err := s.members.Membership(ctx, s.tenant, s.actor.Subject)
		if err != nil {
			return err
		}
		if !role.CanManage() && self != s.employee {
			return platform.Fail(404, "employee_not_found", "Сотрудник не найден.")
		}
		issuer, subject, err := s.repo.OwnerIdentity(ctx, s.tenant)
		if err != nil {
			return err
		}
		owner, err := s.members.EmployeeForIdentity(ctx, s.tenant, issuer, subject)
		if err != nil {
			return err
		}
		facts, err := s.repo.EmploymentFacts(ctx, s.tenant, s.employee)
		if err != nil {
			return err
		}
		if facts.Period == "" {
			return platform.Fail(404, "employee_not_found", "Сотрудник не найден.")
		}
		access, err := s.members.PeriodAccess(ctx, s.tenant, s.employee, facts, domain.AssignmentAccess{Enterprise: s.tenant, Owner: s.employee == owner})
		if err != nil {
			return err
		}
		result, err = settings.EffectiveRights(access, func(id string) ([]string, error) { return s.repo.ActiveDepartmentPath(ctx, s.tenant, id) })
		return err
	})
	return result, err
}
