package main

import (
	"context"
	"errors"
	"github.com/google/uuid"
	"neiroot/internal/contracts"
	"neiroot/internal/platform"
	"neiroot/internal/platform/identity"
	app "neiroot/services/core/internal/modules/ecosystem/application"
	settings "neiroot/services/core/internal/modules/settings/application"
	"neiroot/services/core/internal/modules/settings/domain"
	"net/http"
	"strings"
)

type directoryData struct {
	groups       map[string]string
	cards        []app.EmployeeDirectoryCard
	options      contracts.WorkFilterOptions
	hire, former bool
}

func (h employeeWorkspaceHTTP) listEmployeeDirectory(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	value, err := h.directory(w, r, nil)
	if err != nil {
		platform.WriteError(w, r, err)
		return
	}
	platform.JSON(w, 200, value)
}

func (h employeeWorkspaceHTTP) workspaceDirectory(w http.ResponseWriter, r *http.Request, s employeeSession) (any, error) {
	return h.directory(w, r, &s)
}

func (h employeeWorkspaceHTTP) directory(w http.ResponseWriter, r *http.Request, local *employeeSession) (any, error) {
	limit, offset, err := platform.Pagination(r)
	if err != nil {
		return nil, err
	}
	q := r.URL.Query()
	selected := q.Get("enterpriseId")
	filter := app.DirectoryFilter{Department: q.Get("departmentId"), Position: q.Get("positionId"), Status: contracts.WorkFilter(q.Get("status")), Search: q.Get("search")}
	for _, p := range []*string{&selected, &filter.Department, &filter.Position} {
		if *p != "" {
			id, e := uuid.Parse(*p)
			if e != nil {
				return nil, platform.Fail(400, "invalid_filter", "Проверьте параметры списка.")
			}
			*p = id.String()
		}
	}
	if filter.Status == "" {
		filter.Status = "working"
	}
	if !filter.Status.Valid() {
		return nil, platform.Fail(422, "invalid_status", "Проверьте статус.")
	}
	ctx := r.Context()
	subject := identity.Current(ctx).Subject
	link := app.EmployeeDirectoryCardRef{}
	options := strings.HasSuffix(r.URL.Path, "/filter-options")
	match := r.Method == http.MethodPost
	var data directoryData
	if local != nil {
		if selected != "" && selected != local.tenant {
			return nil, platform.Fail(400, "invalid_enterprise", "Проверьте выбранное предприятие.")
		}
		selected = local.tenant
		if local.employee != "" {
			link = app.EmployeeDirectoryCardRef{EnterpriseID: selected, EmployeeID: local.employee}
			filter = app.DirectoryFilter{Status: "all"}
			limit = 1
			offset = 0
		}
		data, err = h.readDirectory(ctx, *local, filter, options)
		if err != nil {
			return nil, err
		}
		if match {
			if !data.hire || local.workspace.Archived {
				return nil, platform.Fail(403, "hire_forbidden", "Нет права принимать сотрудников.")
			}
			selected = ""
		}
		if local.employee != "" {
			found := false
			for _, c := range data.cards {
				if c.Ref() == link {
					found = true
					break
				}
			}
			if !found {
				return nil, platform.Fail(404, "employee_not_found", "Сотрудник не найден.")
			}
			if q.Get("localOnly") != "true" {
				selected = ""
			}
		}
	}
	if local == nil || selected == "" {
		personal, e := h.personal.Get(ctx, h.issuer, subject)
		if e != nil {
			return nil, e
		}
		if personal.Name == nil {
			return nil, platform.Fail(403, "onboarding_required", "Сначала назовите личную экосистему.")
		}
		enterprises := []contracts.WorkOption{}
		for _, enterprise := range personal.Enterprises {
			if selected != "" && selected != enterprise.ID || local != nil && local.tenant == enterprise.ID {
				continue
			}
			session, e := h.session(ctx, enterprise.ID)
			var part directoryData
			if e == nil {
				part, e = h.readDirectory(ctx, session, filter, options)
				session.workspace.DB.Pool.Close()
			}
			var failure *platform.Error
			if errors.As(e, &failure) && (failure.Code == "enterprise_not_found" || failure.Code == "enterprise_forbidden" || failure.Code == "work_access_suspended") {
				continue
			}
			if e != nil {
				return nil, e
			}
			data.cards = append(data.cards, part.cards...)
			if data.groups == nil {
				data.groups = map[string]string{}
			}
			for period, group := range part.groups {
				data.groups[period] = group
			}
			data.hire = data.hire || part.hire
			data.former = data.former || part.former
			data.options.Departments = append(data.options.Departments, part.options.Departments...)
			data.options.Positions = append(data.options.Positions, part.options.Positions...)
			enterprises = append(enterprises, contracts.WorkOption{Id: uuid.MustParse(enterprise.ID), EnterpriseId: uuid.MustParse(enterprise.ID), Name: session.workspace.Name})
		}
		data.options.Enterprises = &enterprises
	}
	app.LinkInvitedCards(data.cards, data.groups)
	if match {
		var input contracts.WorkMatchQuery
		if e := platform.Decode(w, r, &input); e != nil {
			return nil, e
		}
		if input.Phone == nil && input.Email == nil {
			return nil, platform.Fail(422, "invalid_contact", "Укажите телефон или почту.")
		}
		return app.MatchContacts(data.cards, input), nil
	}
	if options {
		data.options.Statuses = []contracts.WorkFilter{"working"}
		if data.hire {
			data.options.Statuses = append(data.options.Statuses, "connected", "pending", "expired", "revoked", "declined", "error", "suspended")
		}
		if data.former {
			data.options.Statuses = append(data.options.Statuses, "dismissed", "all")
		}
		if data.options.Departments == nil {
			data.options.Departments = []contracts.WorkOption{}
		}
		if data.options.Positions == nil {
			data.options.Positions = []contracts.WorkOption{}
		}
		return data.options, nil
	}
	if link.EmployeeID == "" {
		former := filter.Status == "dismissed" || filter.Status == "all"
		if former && !data.former || !former && filter.Status != "working" && !data.hire {
			return nil, platform.Fail(403, "status_forbidden", "Статус недоступен.")
		}
	}
	if !filter.Compatible(data.options) {
		return nil, platform.Fail(400, "invalid_filter", "Отдел и должность должны относиться к одному предприятию.")
	}
	page := app.Directory(data.cards, filter, limit, offset, link)
	if err := app.PhotoLookup(h.photos).AttachDirectory(ctx, data.cards, page); err != nil {
		return nil, platform.Fail(503, "photo_unavailable", "Не удалось загрузить фотографии.")
	}
	result := contracts.WorkDirectoryPage{Items: []contracts.WorkReadCard{}, Total: page.Total, CategoryTotal: page.CategoryTotal, Limit: limit, Offset: offset}
	for _, row := range page.Items {
		value := directoryResponse(row, local == nil)
		if link.EmployeeID != "" {
			// Check only the selected card, never every employee in a directory.
			for i := range value.Places {
				place := &value.Places[i]
				if place.Period == nil || place.Period.State != "open" || place.SuspensionReason != nil {
					continue
				}
				if err := h.dismissalAction(ctx, *local, place); err != nil {
					return nil, err
				}
			}
			return value, nil
		}
		result.Items = append(result.Items, value)
	}
	if link.EmployeeID != "" {
		return nil, platform.Fail(404, "employee_not_found", "Сотрудник не найден.")
	}
	return result, nil
}

// Project only the authorized local fields for clients transitioning to places.
func directoryResponse(row app.DirectoryRow, personal bool) contracts.WorkReadCard {
	e := row.Employee
	fields := contracts.VisibleEmployee{ID: e.ID, Photo: e.Photo, FullName: e.FullName, FirstName: e.FirstName, LastName: e.LastName, MiddleName: e.MiddleName, InvitationState: e.InvitationState}
	if e.Email != "" {
		fields.Email = &e.Email
	}
	if e.Phone != "" {
		fields.Phone = &e.Phone
	}
	if e.Role != "" {
		fields.Role = &e.Role
	}
	if e.AccessState != "" {
		fields.AccessState = &e.AccessState
		fields.CreatedAt = &e.CreatedAt
	}
	value := contracts.WorkReadCard{Profile: row.Profile, Places: row.Places, CardEnterpriseId: row.CardEnterpriseId, CardEmployeeId: row.CardEmployeeId}
	if personal {
		value.Employee = &fields
		value.Enterprises = &row.Enterprises
		return value
	}
	value.ID = &fields.ID
	value.Photo = fields.Photo
	value.FullName = &fields.FullName
	value.FirstName = &fields.FirstName
	value.LastName = &fields.LastName
	value.MiddleName = fields.MiddleName
	value.Email = fields.Email
	value.Phone = fields.Phone
	value.Role = fields.Role
	value.AccessState = fields.AccessState
	value.CreatedAt = fields.CreatedAt
	value.InvitationState = fields.InvitationState
	return value
}

func (h employeeWorkspaceHTTP) readDirectory(ctx context.Context, s employeeSession, filter app.DirectoryFilter, options bool) (directoryData, error) {
	var data directoryData
	tenant, subject := s.tenant, s.actor.Subject
	enterprise := contracts.EmployeeDirectoryEnterprise{Id: uuid.MustParse(tenant), Name: s.workspace.Name}
	err := s.workspace.DB.Within(ctx, tenant, func(ctx context.Context) error {
		role, own, err := s.members.Membership(ctx, tenant, subject)
		if err != nil {
			return err
		}
		if s.workspace.Archived && role != "owner" {
			return platform.Fail(403, "enterprise_forbidden", "Нет доступа к предприятию.")
		}
		rights, err := (settings.WorkAccess{Membership: s.members, Participation: s.repo}).ForSubject(ctx, tenant, subject)
		if err != nil {
			return err
		}
		if role != "owner" && !rights.PeriodOpen {
			history, e := s.repo.HasEmploymentHistory(ctx, tenant, own)
			if e != nil {
				return e
			}
			if history {
				return platform.Fail(403, "enterprise_forbidden", "Нет доступа к предприятию.")
			}
		}
		manager := rights.Owner || role.CanManage() && (!rights.PeriodOpen || rights.Role.CanManage())
		data.hire = manager || len(rights.Sources("hire", nil)) > 0
		full := manager || len(rights.Sources("assign_enterprise", nil)) > 0
		data.former = data.hire || full
		status := filter.Status
		historical := full && (status == "all" || status == "dismissed")
		if status == "dismissed" && !full && options {
			return nil
		}
		if options || filter.Department != "" && filter.Position != "" {
			data.options, err = s.repo.DirectoryOptions(ctx, tenant, historical)
			if options || err != nil {
				return err
			}
		}
		rows, err := s.repo.DirectoryCards(ctx, tenant, "")
		if err != nil || len(rows) == 0 {
			return err
		}
		ids := make([]string, len(rows))
		for i, row := range rows {
			ids[i] = row.ID
		}
		grants, err := s.members.Grants(ctx, tenant, ids)
		if err != nil {
			return err
		}
		origins, err := s.repo.DirectoryOrigins(ctx, tenant)
		if err != nil {
			return err
		}
		work, err := s.repo.DirectoryWork(ctx, tenant, historical)
		if err != nil {
			return err
		}
		canDismiss := len(rights.Sources("dismiss", nil)) > 0
		var restrictions map[string]domain.Restrictions
		if data.hire || canDismiss {
			restrictions, err = s.members.Restrictions(ctx, tenant, "")
			if err != nil {
				return err
			}
		}
		_, ownerSubject, err := s.repo.OwnerIdentity(ctx, tenant)
		if err != nil {
			return err
		}
		canAssign := len(rights.Sources("assign_enterprise", nil)) > 0
		var roots []string
		for _, basis := range rights.Bases {
			if basis.Department != "" && len(rights.Sources("assign_enterprise", []string{basis.Department})) > 0 {
				canAssign = true
				roots = append(roots, basis.Department)
			}
		}
		var visibleHistory map[string]bool
		if !full && len(roots) > 0 {
			visibleHistory, err = s.repo.BranchHistoryEmployees(ctx, tenant, roots)
			if err != nil {
				return err
			}
		}
		var subjects []string
		for _, g := range grants {
			if g.Subject != "" && (!g.AccessRevoked || data.former) {
				subjects = append(subjects, g.Subject)
			}
		}
		profiles, err := h.workspaces.Profiles(ctx, h.issuer, subjects)
		if err != nil {
			return err
		}
		for _, row := range rows {
			g, ok := grants[row.ID]
			if !ok {
				continue
			}
			var current, history []contracts.WorkAssignment
			former := false
			var state domain.Restrictions
			if w := work[row.ID]; w != nil {
				former = w.Closed && !w.Open
				if w.Open {
					state = restrictions[w.Period.Id.String()]
					if state.Version == 0 {
						state.Version = 1
					}
				}
				current = w.Current
				history = w.History
			}
			if former && !data.former || !former && g.AccessRevoked {
				continue
			}
			origin := origins[row.ID]
			if origin.EmployeeID != "" && row.AccessState == "pending" {
				g.InvitationState = "awaiting_source"
			}
			card := app.NewEmployeeDirectoryCard(row, app.Grant{Subject: g.Subject, Revoked: g.AccessRevoked, Role: string(g.Role), InvitationState: g.InvitationState}, enterprise, origin)
			card.Project(profiles[g.Subject], own == row.ID, former, data.hire, manager, state.Suspended(), current, history)
			if w := work[row.ID]; w != nil && (w.Open || w.Closed) && (full || own == row.ID || visibleHistory[row.ID]) {
				card.Place.AllowedActions = append(card.Place.AllowedActions, "viewHistory")
				if former {
					card.Place.Period = w.Period
				}
			}
			if former && data.hire && !s.workspace.Archived {
				// A hire-only reader needs the optimistic concurrency key, not history.
				if card.Place.Period == nil {
					card.Place.Period = &contracts.WorkPeriod{Id: work[row.ID].Period.Id, State: "closed"}
				}
				connected := g.Subject != ""
				card.Place.Connected = &connected
				card.Place.AllowedActions = append(card.Place.AllowedActions, "rehire")
				if canAssign {
					card.Place.AllowedActions = append(card.Place.AllowedActions, "assignOnRehire")
				}
			}
			if work[row.ID] != nil && !former {
				card.Place.Period = work[row.ID].Period
				if work[row.ID].Open && !s.workspace.Archived && domain.CanControlAccess(rights.Owner, manager, own == row.ID || g.Subject == subject, g.Subject == ownerSubject, g.Role) {
					card.Place.WorkAccessVersion = &state.Version
					if action := state.Action(); action != "" {
						card.Place.AllowedActions = append(card.Place.AllowedActions, action+"Access")
					}
				}
				// Advertise operations without exposing a hidden role. The write
				// rechecks both the source and destination under the tenant lock.
				if work[row.ID].Open && !s.workspace.Archived && canAssign && (rights.Owner || g.Subject != ownerSubject && (manager || own != row.ID)) {
					card.Place.AllowedActions = append(card.Place.AllowedActions, "addAssignment")
					if manager || g.Role != "admin" {
						card.Place.AllowedActions = append(card.Place.AllowedActions, "changeAssignment")
					}
				}
			}
			if canDismiss && state.Automatic {
				period := work[row.ID].Period.Id.String()
				d := app.Dismissal{Tenant: tenant, Employee: row.ID, Period: period, Actor: subject}
				e := s.authorizeDismissal(ctx, d)
				var denied *platform.Error
				if e == nil {
					pending, err := s.repo.PendingDismissal(ctx, d)
					if err != nil {
						return err
					}
					reason := "Ожидаем результат перевода."
					if pending.ID != uuid.Nil {
						request := contracts.WorkOperation{Kind: contracts.WorkOperationKindDismissal, OperationId: pending.ID, State: contracts.WorkOperationState(pending.State), Version: pending.Version, AllowedActions: []string{}}
						if request.State == contracts.WorkOperationStateAwaitingDecision {
							reason = "Требуется решение по увольнению."
							if !s.workspace.Archived {
								request.AllowedActions = []string{"cancel", "confirm"}
							}
						}
						card.Place.DismissalRequest = &request
					}
					card.Place.SuspensionReason = &reason
				} else if !errors.As(e, &denied) || denied.Code != "dismiss_forbidden" {
					return e
				}
			}
			data.cards = append(data.cards, card)
		}
		return nil
	})
	if err == nil && !options {
		var employees []string
		for _, card := range data.cards {
			if card.Place.Period != nil {
				employees = append(employees, card.Ref().EmployeeID)
			}
		}
		data.groups, err = h.workspaces.InvitationGroups(ctx, s.tenant, employees)
	}
	return data, err
}

func (h employeeWorkspaceHTTP) photos(ctx context.Context, subjects []string) (map[string]string, error) {
	return h.personal.Photos(ctx, h.issuer, subjects)
}

func (h employeeWorkspaceHTTP) dismissalAction(ctx context.Context, session employeeSession, place *contracts.WorkPlace) error {
	tenant := place.EnterpriseId.String()
	if tenant != session.tenant {
		var err error
		session, err = h.session(ctx, tenant)
		if err != nil {
			return err
		}
		defer session.workspace.DB.Pool.Close()
	}
	if session.workspace.Archived {
		return nil
	}
	err := session.workspace.DB.Within(ctx, tenant, func(ctx context.Context) error {
		return session.authorizeDismissal(ctx, app.Dismissal{Tenant: tenant, Employee: place.EmployeeId.String(), Period: place.Period.Id.String(), Actor: session.actor.Subject})
	})
	var denied *platform.Error
	if errors.As(err, &denied) && (denied.Status == 403 || denied.Status == 404) {
		return nil
	}
	if err == nil {
		place.AllowedActions = append(place.AllowedActions, "dismiss")
	}
	return err
}
