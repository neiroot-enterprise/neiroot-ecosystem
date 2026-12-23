package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"

	"neiroot/internal/contracts"
	"neiroot/internal/platform"
	"neiroot/internal/platform/identity"
	"neiroot/internal/security"
	ecosystemPG "neiroot/services/core/internal/modules/ecosystem/adapters/outbound"
	ecosystemApp "neiroot/services/core/internal/modules/ecosystem/application"
	settingsPG "neiroot/services/core/internal/modules/settings/adapters/outbound"
	settingsApp "neiroot/services/core/internal/modules/settings/application"
	settingsDomain "neiroot/services/core/internal/modules/settings/domain"
)

const employeeWorkspacePath = "/api/v2/enterprises/{enterpriseId:[0-9a-f-]{36}}"
const employeePath = "/employees/{employeeId:[0-9a-f-]{36}}"

type employeeWorkspaceHTTP struct {
	workspaces        ecosystemPG.EmployeeWorkspaces
	personal          ecosystemApp.PersonalEcosystemService
	identity          settingsApp.Identity
	cipher            *settingsPG.InvitationCipher
	issuer, publicURL string
}

type employeeSession struct {
	workspace        ecosystemPG.EmployeeWorkspace
	settings         *settingsApp.Service
	members          settingsPG.WorkspaceRepository
	repo             ecosystemPG.WorkspaceEmployees
	employees        *ecosystemApp.Service
	assignments      ecosystemApp.WorkspaceAssignments
	actor            security.Principal
	tenant, employee string
}

func (h employeeWorkspaceHTTP) session(ctx context.Context, tenant string) (employeeSession, error) {
	workspace, err := h.workspaces.Open(ctx, tenant)
	if err != nil {
		return employeeSession{}, err
	}
	repo := ecosystemPG.WorkspaceEmployees{Repository: ecosystemPG.Repository{DB: workspace.DB}}
	members := settingsPG.WorkspaceRepository{
		Repository: settingsPG.Repository{DB: workspace.DB, InvitationCipher: h.cipher},
		Issuer:     h.issuer, Name: workspace.Name, OpenPeriod: repo.OpenPeriod, IsOwner: repo.Owns,
	}
	settings := &settingsApp.Service{Repo: &members, Tx: workspace.DB, PublicURL: h.publicURL, Workspace: true,
		Owner: &repo, WorkspaceIssuer: h.issuer, Inbox: &members, Registrations: &members, Profiles: &repo, Identity: h.identity,
		CheckMutation: func() error {
			if workspace.Archived {
				return platform.Fail(409, "enterprise_archived", "Предприятие находится в архиве.")
			}
			return nil
		},
		EmployeeEmail: func(ctx context.Context, tenant, employee string) (string, error) {
			record, err := repo.Get(ctx, tenant, employee)
			return record.Email, err
		},
	}
	employees := &ecosystemApp.Service{Photos: h.photos, Repo: &repo, Tx: workspace.DB, Access: settings,
		PublicURL: h.publicURL, Workspace: true,
		AuthorizeEmployee: func(ctx context.Context, tenant, subject, employee string) error {
			_, _, err := members.Membership(ctx, tenant, subject)
			if err == nil {
				grants, e := members.Grants(ctx, tenant, []string{employee})
				if e != nil {
					return e
				}
				if g, ok := grants[employee]; ok && !g.AccessRevoked {
					period, e := repo.OpenPeriod(ctx, tenant, employee)
					if e != nil || period != "" {
						return e
					}
					history, e := repo.HasEmploymentHistory(ctx, tenant, employee)
					if e != nil || !history {
						return e
					}
				}
			}
			var failure *platform.Error
			if err != nil && !errors.As(err, &failure) {
				return err
			}
			return platform.Fail(404, "employee_not_found", "Сотрудник не найден.")
		},
	}
	settings.Employees = employees
	s := employeeSession{workspace: workspace, settings: settings, members: members, repo: repo, employees: employees,
		assignments: ecosystemApp.WorkspaceAssignments{StartEmploymentRole: members.StartEmploymentRole, Repo: &repo, Tx: workspace.DB, Employees: employees, RevokeAccess: members.RevokeAssignmentAccess},
		actor:       identity.Current(ctx), tenant: tenant}
	settings.ResolveRolePeriod = func(ctx context.Context, tenant, employee, expected string) (string, error) {
		if err := repo.LockEmploymentFacts(ctx); err != nil {
			return "", err
		}
		grants, err := members.Grants(ctx, tenant, []string{employee})
		if err != nil {
			return "", err
		}
		if subject := grants[employee].Subject; subject != "" {
			owner, err := repo.Owns(ctx, tenant, h.issuer, subject)
			if err != nil {
				return "", err
			}
			if owner {
				return "", platform.Fail(403, "owner_protected", "Роль владельца нельзя изменить.")
			}
		}
		period, err := repo.OpenPeriod(ctx, tenant, employee)
		if err != nil {
			return "", err
		}
		if expected != "" && period != expected {
			return "", platform.Fail(409, "period_changed", "Период работы сотрудника изменился.")
		}
		if period == "" {
			history, err := repo.HasEmploymentHistory(ctx, tenant, employee)
			if err != nil {
				return "", err
			}
			if history {
				return "", platform.Fail(409, "period_changed", "Период работы завершён.")
			}
		}
		return period, nil
	}
	settings.AuthorizeInvitationAccess = func(ctx context.Context, tenant, actor string) error {
		_, err := s.authorizeHire(ctx, actor, true)
		return err
	}
	employees.AuthorizeCreation = func(ctx context.Context, tenant, actor string, input ecosystemApp.Input) error {
		owner, err := s.authorizeHire(ctx, actor, true)
		if err != nil {
			return err
		}
		if input.Role == "admin" && !owner {
			return platform.Fail(403, "forbidden", "Создавать администратора может только владелец предприятия.")
		}
		return nil
	}
	s.assignments.AuthorizeUpdate = s.authorizeAssignmentUpdate
	return s, nil
}

type employeeAction func(http.ResponseWriter, *http.Request, employeeSession) (any, error)

type departmentTarget struct {
	DepartmentID json.RawMessage `json:"departmentId"`
}

func (target departmentTarget) reference() (contracts.EnterpriseEmployeeAssignmentReference, error) {
	var reference contracts.EnterpriseEmployeeAssignmentReference
	if err := json.Unmarshal(target.DepartmentID, &reference.DepartmentID); err != nil {
		return reference, platform.Fail(422, "invalid_department", "Укажите отдел или назначение без отдела.")
	}
	return reference, nil
}

func assignmentReferences(targets []departmentTarget) ([]contracts.EnterpriseEmployeeAssignmentReference, error) {
	if targets == nil {
		return nil, platform.Fail(422, "invalid_assignments", "Укажите добавляемые и снимаемые назначения.")
	}
	items := make([]contracts.EnterpriseEmployeeAssignmentReference, 0, len(targets))
	for _, target := range targets {
		item, err := target.reference()
		if err != nil {
			return nil, err
		}
		items = append(items, item)
	}
	return items, nil
}

func (h employeeWorkspaceHTTP) action(status int, public, publish bool, handle employeeAction) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if public {
			w.Header().Set("Cache-Control", "no-store")
		}
		ctx := r.Context()
		tenant := chi.URLParam(r, "enterpriseId")
		employee := chi.URLParam(r, "employeeId")
		if _, err := uuid.Parse(tenant); err != nil {
			platform.WriteError(w, r, platform.Fail(404, "enterprise_not_found", "Предприятие не найдено."))
			return
		}
		if employee != "" {
			if _, err := uuid.Parse(employee); err != nil {
				platform.WriteError(w, r, platform.Fail(404, "employee_not_found", "Сотрудник не найден."))
				return
			}
		}
		if !public {
			completed, err := h.personal.Completed(ctx, h.issuer, identity.Current(ctx).Subject)
			if err != nil {
				platform.WriteError(w, r, platform.Fail(503, "ecosystem_unavailable", "Личная экосистема временно недоступна."))
				return
			}
			if !completed {
				platform.WriteError(w, r, platform.Fail(403, "onboarding_required", "Сначала назовите личную экосистему."))
				return
			}
		}
		session, err := h.session(ctx, tenant)
		if err != nil {
			platform.WriteError(w, r, err)
			return
		}
		defer session.workspace.DB.Pool.Close()
		if !public && r.Method == http.MethodGet && session.workspace.Archived {
			err = session.workspace.DB.Within(ctx, tenant, func(ctx context.Context) error {
				owner, err := session.repo.Owns(ctx, tenant, h.issuer, session.actor.Subject)
				if err == nil && !owner {
					return platform.Fail(404, "enterprise_not_found", "Предприятие не найдено.")
				}
				return err
			})
			if err != nil {
				platform.WriteError(w, r, err)
				return
			}
		}
		session.employee = employee
		if employee != "" && (strings.HasSuffix(r.URL.Path, "/invitation") || strings.HasSuffix(r.URL.Path, "/invitation/refresh")) {
			err := h.workspaces.WithinInvitationBatch(ctx, tenant, employee, "", nil, func(b *batch) error {
				if b == nil {
					return nil
				}
				for _, ref := range b.Routes {
					if ref.Employee == employee {
						return session.workspace.DB.Within(ctx, tenant, func(tx context.Context) error {
							if _, err := session.authorizeHire(tx, session.actor.Subject, true); err != nil {
								return err
							}
							period, err := session.repo.OpenPeriod(tx, tenant, employee)
							if err == nil && period == ref.Period {
								return platform.Fail(409, "group_invitation", "Откройте общую ссылку в карточке сотрудника.")
							}
							return err
						})
					}
				}
				return nil
			})
			if err != nil {
				platform.WriteError(w, r, err)
				return
			}
		}
		value, err := handle(w, r, session)
		// Do not distinguish a missing card from an inaccessible workplace.
		var failure *platform.Error
		if employee != "" && r.Method == http.MethodGet && errors.As(err, &failure) && failure.Code == "enterprise_forbidden" {
			err = platform.Fail(404, "employee_not_found", "Сотрудник не найден.")
		}
		if err == nil && publish {
			if failure := session.members.PublishPending(ctx, tenant, h.workspaces.PublishParticipation); failure != nil {
				err = platform.Fail(503, "participation_pending", "Изменение сохранено. Повторите запрос для обновления личной экосистемы.")
			}
		}
		if err != nil {
			platform.WriteError(w, r, err)
			return
		}
		if status == http.StatusNoContent {
			w.WriteHeader(status)
			return
		}
		responseStatus := status
		if op, ok := value.(contracts.WorkOperation); ok && r.Method == http.MethodPost && (op.State == "pending" || op.State == "target_assigned" || op.State == "awaiting_reconciliation" || op.State == "awaiting_decision") {
			responseStatus = http.StatusAccepted
		}
		platform.JSON(w, responseStatus, value)
	}
}

func (h employeeWorkspaceHTTP) public(r chi.Router) {
	public := func(status int, handle employeeAction) http.HandlerFunc {
		return h.action(status, true, false, func(w http.ResponseWriter, r *http.Request, s employeeSession) (any, error) {
			return handle(w, r, s)
		})
	}
	r.Post(employeeWorkspacePath+"/invitations/resolve", public(200, func(w http.ResponseWriter, r *http.Request, s employeeSession) (any, error) {
		var input contracts.TokenInput
		if err := platform.Decode(w, r, &input); err != nil {
			return nil, err
		}
		if result, found, err := h.deliverGroup(r.Context(), s, input.Token, nil, false); found || err != nil {
			return result, err
		}
		if s.workspace.Archived {
			return nil, platform.Fail(404, "invitation_not_found", "Приглашение не найдено.")
		}
		return s.settings.Resolve(r.Context(), input.Token)
	}))
	r.Post(employeeWorkspacePath+"/invitations/register", public(204, func(w http.ResponseWriter, r *http.Request, s employeeSession) (any, error) {
		var input contracts.EnterpriseInvitationRegistration
		if err := platform.Decode(w, r, &input); err != nil {
			return nil, err
		}
		if _, found, err := h.deliverGroup(r.Context(), s, input.Token, &input, false); found || err != nil {
			return nil, err
		}
		if s.workspace.Archived {
			return nil, platform.Fail(404, "invitation_not_found", "Приглашение не найдено.")
		}
		if err := s.settings.RegisterInvitee(r.Context(), input); err != nil {
			return nil, err
		}
		h.syncInvitationRoutes(r.Context(), s)
		return nil, nil
	}))
}

func (h employeeWorkspaceHTTP) protected(r chi.Router) {
	r.Get("/api/v2/me/invitations", h.teamInvitations)
	r.Get("/api/v2/me/employees", h.listEmployeeDirectory)
	r.Get("/api/v2/me/employees/filter-options", h.listEmployeeDirectory)
	r.Get("/api/v2/me/notifications", h.notifications)
	r.Post("/api/v2/me/notifications/read", h.notifications)
	r.Get("/api/v2/me/employment-history", h.personalHistory)
	r.Get("/api/v2/me/profile", h.profile)
	r.Patch("/api/v2/me/profile", h.profile)
	r.Route(employeeWorkspacePath, func(r chi.Router) {
		r.Post("/restore-preview", h.action(200, false, false, h.enterpriseRestore(false)))
		r.Post("/restore", h.action(204, false, true, h.enterpriseRestore(true)))
		r.Post("/permission-preview", h.action(200, false, false, policyAction("")))
		for _, entry := range []struct{ path, kind string }{{"/departments/{objectId:[0-9a-f-]{36}}/permissions", "department"}, {"/positions/{objectId:[0-9a-f-]{36}}/permissions", "position"}} {
			handler := h.action(200, false, false, policyAction(entry.kind))
			r.Get(entry.path, handler)
			r.Put(entry.path, handler)
		}
		r.Get("/employees/access", h.action(200, false, false, func(_ http.ResponseWriter, r *http.Request, s employeeSession) (any, error) {
			access := contracts.EnterpriseEmployeeAccess{Name: s.workspace.Name, Archived: s.workspace.Archived}
			err := s.workspace.DB.Within(r.Context(), s.tenant, func(ctx context.Context) error {
				role, employee, err := s.members.Membership(ctx, s.tenant, s.actor.Subject)
				if err != nil {
					return err
				}
				access.Role, access.EmployeeID = contracts.Role(role), employee
				if access.Archived {
					return nil
				}
				rights, err := (settingsApp.WorkAccess{Membership: s.members, Participation: s.repo}).ForSubject(ctx, s.tenant, s.actor.Subject)
				if err != nil {
					return err
				}
				access.CanHire = len(rights.Sources("hire", nil)) > 0
				if !access.CanHire && role == settingsDomain.Admin && !rights.Suspended && !rights.PeriodOpen {
					history, err := s.repo.HasEmploymentHistory(ctx, s.tenant, employee)
					if err != nil {
						return err
					}
					access.CanHire = !history
				}
				access.CanAssign = len(rights.Sources("assign_enterprise", nil)) > 0
				if !access.CanAssign {
					for _, basis := range rights.Bases {
						if basis.Permission == "assign_branch" && len(rights.Sources("assign_enterprise", []string{basis.Department})) > 0 {
							access.CanAssign = true
							access.RequiresDepartment = true
							break
						}
					}
				}
				return nil
			})
			return access, err
		}))
		r.Get("/employees/departments", h.action(200, false, false, func(_ http.ResponseWriter, r *http.Request, s employeeSession) (any, error) {
			var departments contracts.CatalogList
			err := s.workspace.DB.Within(r.Context(), s.tenant, func(ctx context.Context) error {
				role, err := s.members.Role(ctx, s.tenant, s.actor.Subject)
				if err != nil {
					return err
				}
				if !role.CanManage() {
					return platform.Fail(403, "forbidden", "Справочник доступен владельцу и администратору.")
				}
				departments, err = s.repo.Departments(ctx, s.tenant)
				return err
			})
			return departments, err
		}))

		r.Get("/employees", h.action(200, false, false, h.workspaceDirectory))
		r.Post("/employees/contact-matches", h.action(200, false, false, h.workspaceDirectory))
		r.Get("/employees/filter-options", h.action(200, false, false, h.workspaceDirectory))
		r.Post("/employees", h.action(201, false, true, h.createWorkspaceEmployee))
		r.Get(employeePath+"/permissions", h.action(200, false, false, employeePermissions))
		r.Get(employeePath+"/history", h.action(200, false, false, employeeHistory))
		r.Get(employeePath, h.action(200, false, false, h.workspaceDirectory))
		r.Patch(employeePath, h.action(200, false, false, h.correctPendingName))
		r.Get(employeePath+"/photo-preview", h.action(200, false, false, func(w http.ResponseWriter, r *http.Request, s employeeSession) (any, error) {
			w.Header().Set("Cache-Control", "no-store")
			photo, err := s.employees.GetPhotoPreview(r.Context(), s.actor.Subject, s.tenant, s.employee, func(ctx context.Context, subject string) (string, error) {
				return h.personal.PhotoPreview(ctx, h.issuer, subject)
			})
			return contracts.EmployeePhotoPreview{Photo: photo}, err
		}))
		r.Patch(employeePath+"/role", h.action(204, false, true, func(w http.ResponseWriter, r *http.Request, s employeeSession) (any, error) {
			var input struct {
				Role     contracts.AssignableRole `json:"role"`
				PeriodID *uuid.UUID               `json:"periodId,omitempty"`
			}
			if err := platform.Decode(w, r, &input); err != nil {
				return nil, err
			}
			var period string
			if input.PeriodID != nil {
				period = input.PeriodID.String()
			}
			return nil, s.settings.ChangePeriodRole(r.Context(), s.actor, s.tenant, s.employee, string(input.Role), period)
		}))
		r.Get(employeePath+"/invitation-group", h.action(200, false, false, h.invitationGroup))
		r.Post(employeePath+"/invitation-group", h.action(200, false, false, h.invitationGroup))
		r.Post("/invitations/receipt", h.action(200, false, false, h.invitationReceipt))
		r.Post("/invitations/claim", h.action(204, false, false, h.claimGroup))
		r.Get(employeePath+"/invitation", h.action(200, false, false, func(_ http.ResponseWriter, r *http.Request, s employeeSession) (any, error) {
			return s.withInvitationPeriod(r.Context(), r.URL.Query().Get("periodId"), func(ctx context.Context) (any, error) {
				return s.invitation(ctx, false)
			})
		}))
		r.Post(employeePath+"/invitation/refresh", h.action(200, false, false, func(_ http.ResponseWriter, r *http.Request, s employeeSession) (any, error) {
			return s.refreshEmployeeInvitation(r.Context(), r.URL.Query().Get("periodId"), r.Header.Get("Idempotency-Key"))
		}))
		r.Post(employeePath+"/invitation", h.action(201, false, false, func(_ http.ResponseWriter, r *http.Request, s employeeSession) (any, error) {
			key := r.Header.Get("Idempotency-Key")
			if len(key) < 16 || len(key) > 100 {
				return nil, platform.Fail(400, "idempotency_required", "Необходим ключ повторной отправки.")
			}
			result, err := s.reissueEmployeeInvitation(r.Context(), r.URL.Query().Get("periodId"), key, r.URL.Query().Get("invitationVersion"))
			if err == nil {
				h.syncInvitationRoutes(r.Context(), s)
			}
			return result, err
		}))
		r.Delete(employeePath+"/invitation", h.action(204, false, false, func(_ http.ResponseWriter, r *http.Request, s employeeSession) (any, error) {
			return s.revokeEmployeeInvitation(r.Context(), r.URL.Query().Get("periodId"), r.Header.Get("Idempotency-Key"), r.URL.Query().Get("invitationVersion"))
		}))
		r.Get("/invitation-declines/{invitationId:[0-9a-f-]{36}}", h.action(200, false, false, h.invitationDecline))
		r.Post("/invitations/{invitationId}/accept", h.action(200, false, true, h.teamDecision(true)))
		r.Post("/invitations/{invitationId}/decline", h.action(204, false, false, h.teamDecision(false)))
		r.Post("/invitations/accept", h.action(200, false, true, func(w http.ResponseWriter, r *http.Request, s employeeSession) (any, error) {
			var input contracts.TokenInput
			if err := platform.Decode(w, r, &input); err != nil {
				return nil, err
			}
			if err := s.settings.CheckMutation(); err != nil {
				return nil, err
			}
			item, err := s.settings.Accept(r.Context(), s.actor, input.Token)
			if err == nil {
				h.linkAssignmentsAfterAcceptance(r.Context(), s)
			}
			return contracts.PersonalEnterprise{Id: item.ID, Name: item.Name, Role: contracts.Role(item.Role)}, err
		}))
		decisionPath := "/employee-operations/{operationId}"
		r.Get(employeePath+"/assignment-targets", h.action(200, false, false, h.assignmentTargets))
		r.Get("/employee-operations", h.action(200, false, false, h.readTransfers))
		r.Get(decisionPath, h.action(200, false, false, h.readTransfers))
		r.Post(decisionPath+"/continue", h.action(200, false, true, h.continueTransfer))
		r.Post(decisionPath+"/confirm", h.action(200, false, true, h.dismissalDecision("completed")))
		r.Post(decisionPath+"/cancel", h.action(200, false, false, h.dismissalDecision("cancelled")))
		r.Post(employeePath+"/work-access", h.action(200, false, false, h.changeWorkAccess))
		r.Post(employeePath+"/dismissals", h.action(200, false, true, h.dismissEmployee))
		r.Post(employeePath+"/rehire", h.action(201, false, true, h.rehireEmployee))
		r.Post(employeePath+"/assignment-operations", h.action(200, false, false, h.assignmentOperation))
		r.Get(employeePath+"/assignments", h.action(200, false, false, func(_ http.ResponseWriter, r *http.Request, s employeeSession) (any, error) {
			return s.assignments.Read(r.Context(), s.tenant, s.actor.Subject, s.employee, r.URL.Query().Get("status"))
		}))
		r.Get(employeePath+"/assignments/other-enterprises", h.action(200, false, false, h.otherEnterpriseAssignments))
		r.Patch(employeePath+"/assignments", h.action(204, false, true, func(w http.ResponseWriter, r *http.Request, s employeeSession) (any, error) {
			// Both contracts share this route. Decode the selected format strictly.
			var raw json.RawMessage
			if err := platform.Decode(w, r, &raw); err != nil {
				return nil, err
			}
			var fields map[string]json.RawMessage
			if err := json.Unmarshal(raw, &fields); err != nil {
				return nil, platform.Fail(400, "invalid_request", "Ожидается объект назначения.")
			}
			r.Body = io.NopCloser(bytes.NewReader(raw))
			if _, ok := fields["periodId"]; ok {
				var input contracts.ChangePeriodPositions
				if err := platform.Decode(w, r, &input); err != nil {
					return nil, err
				}
				command := ecosystemApp.PositionChange{
					Tx: s.workspace.DB, Repo: &s.repo, Authorize: s.authorizePositionChange,
					ChangeRole: func(ctx context.Context, tenant, employee, role, period string) error {
						return s.settings.ChangePeriodRole(ctx, s.actor, tenant, employee, role, period)
					},
				}
				return nil, command.Execute(r.Context(), s.tenant, s.actor.Subject, s.employee, r.Header.Get("Idempotency-Key"), input)
			}
			var input struct {
				Add    []departmentTarget `json:"add"`
				Remove []departmentTarget `json:"remove"`
			}
			if err := platform.Decode(w, r, &input); err != nil {
				return nil, err
			}
			add, err := assignmentReferences(input.Add)
			if err != nil {
				return nil, err
			}
			remove, err := assignmentReferences(input.Remove)
			if err != nil {
				return nil, err
			}
			return nil, s.assignments.Update(r.Context(), s.tenant, s.actor.Subject, s.employee,
				contracts.UpdateEnterpriseEmployeeAssignmentsInput{Add: add, Remove: remove})
		}))
		r.Put("/employees/owner/assignments", h.action(200, false, false, func(w http.ResponseWriter, r *http.Request, s employeeSession) (any, error) {
			var input departmentTarget
			if err := platform.Decode(w, r, &input); err != nil {
				return nil, err
			}
			target, err := input.reference()
			if err != nil {
				return nil, err
			}
			return s.assignOwner(r.Context(), target)
		}))
	})
}

func (s employeeSession) invitation(ctx context.Context, refresh bool) (contracts.InvitationLink, error) {
	var inv settingsApp.Invitation
	var err error
	if refresh {
		inv, err = s.settings.RefreshInvitation(ctx, s.actor, s.tenant, s.employee)
	} else {
		inv, err = s.settings.InvitationLink(ctx, s.actor, s.tenant, s.employee)
	}
	if err != nil {
		return contracts.InvitationLink{}, err
	}
	return contracts.InvitationLink{InvitationURL: platform.EmployeeInvitationURL(s.settings.PublicURL, true, s.tenant, inv.Token), ExpiresAt: &inv.ExpiresAt, Version: inv.ID}, nil
}

func (s employeeSession) assignOwner(ctx context.Context, input contracts.EnterpriseEmployeeAssignmentReference) (contracts.Employee, error) {
	return s.assignments.AssignOwner(ctx, s.tenant, s.actor, input, ecosystemApp.OwnerAssignmentAccess{
		EmployeeID: func(ctx context.Context, tenant, subject string) (string, error) {
			role, employee, err := s.members.Membership(ctx, tenant, subject)
			if err != nil {
				return "", err
			}
			if role != settingsDomain.Owner {
				return "", platform.Fail(403, "owner_required", "Действие доступно владельцу предприятия.")
			}
			return employee, nil
		},
		Grant: func(ctx context.Context, tenant, employee string, actor security.Principal) error {
			return s.members.EnsureGrant(ctx, tenant, employee, actor.Email, settingsDomain.Owner, actor.Subject)
		},
	})
}

func (h employeeWorkspaceHTTP) runParticipationPublisher(ctx context.Context) {
	ticker := time.NewTicker(5 * time.Second)
	defer ticker.Stop()
	next := 0
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			next = h.publishParticipations(ctx, next)
		}
	}
}

func (h employeeWorkspaceHTTP) publishParticipations(ctx context.Context, next int) int {
	ctx, cancel := context.WithTimeout(ctx, 4*time.Second)
	defer cancel()
	ids, err := h.workspaces.ReadyIDs(ctx)
	if err != nil {
		if ctx.Err() == nil {
			slog.Warn("participation outbox registry unavailable")
		}
		return next
	}
	// The shared four-second budget may expire before the end of a large registry.
	// Resume at the next workspace rather than starving the tail indefinitely.
	for range ids {
		if ctx.Err() != nil {
			break
		}
		id := ids[next%len(ids)]
		next = (next + 1) % len(ids)
		s, err := h.session(ctx, id)
		if err != nil {
			continue
		}
		err = s.members.PublishPending(ctx, id, h.workspaces.PublishParticipation)
		h.syncInvitationRoutes(ctx, s)
		h.resumeAssignmentOperations(ctx, s)
		if !s.workspace.Archived {
			var ids []uuid.UUID
			scanErr := s.workspace.DB.Within(ctx, id, func(ctx context.Context) error { var err error; ids, err = s.repo.ReadyDismissals(ctx, id); return err })
			if scanErr != nil && ctx.Err() == nil {
				slog.Warn("dismissal scan postponed", "enterpriseId", id)
			}
			for _, op := range ids {
				if ctx.Err() != nil {
					break
				}
				if e := s.reconcileDismissal(ctx, op); e != nil && ctx.Err() == nil {
					slog.Warn("dismissal reconciliation postponed", "enterpriseId", id, "operationId", op)
				}
			}
		}
		s.workspace.DB.Pool.Close()
		if err != nil && ctx.Err() == nil {
			slog.Warn("participation outbox postponed", "enterpriseId", id)
		}
	}
	return next
}
