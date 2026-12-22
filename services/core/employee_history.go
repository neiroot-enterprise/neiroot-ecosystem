package main

import (
	"context"
	"github.com/google/uuid"
	"neiroot/internal/contracts"
	"neiroot/internal/platform"
	settings "neiroot/services/core/internal/modules/settings/application"
	"net/http"
	"slices"
	"strings"
)

func historyPage(items []contracts.WorkHistory, limit, offset int) contracts.WorkHistoryPage {
	page := contracts.WorkHistoryPage{Total: len(items), CategoryTotal: len(items), Limit: limit, Offset: offset, Items: []contracts.WorkHistory{}}
	if offset < len(items) {
		page.Items = items[offset:][:min(limit, len(items)-offset)]
	}
	return page
}

func (s employeeSession) history(ctx context.Context, personal bool) ([]contracts.WorkHistory, error) {
	var result []contracts.WorkHistory
	err := s.workspace.DB.Within(ctx, s.tenant, func(ctx context.Context) error {
		own, err := s.members.EmployeeForIdentity(ctx, s.tenant, s.members.Issuer, s.actor.Subject)
		if err != nil {
			return err
		}
		if personal {
			if own == "" {
				return nil
			}
			result, err = s.repo.WorkHistory(ctx, s.tenant, own, true, nil)
			if err != nil {
				return err
			}
			return s.resolveHistoryActors(ctx, result)
		}
		role, _, err := s.members.Membership(ctx, s.tenant, s.actor.Subject)
		if err != nil {
			return err
		}
		denied := platform.Fail(404, "employee_not_found", "Сотрудник не найден.")
		if s.workspace.Archived && role != "owner" {
			return denied
		}
		full := own == s.employee || role == "owner"
		var roots []string
		if !full {
			rights, err := (settings.WorkAccess{Membership: s.members, Participation: s.repo}).ForSubject(ctx, s.tenant, s.actor.Subject)
			if err != nil {
				return err
			}
			full = len(rights.Sources("assign_enterprise", nil)) > 0
			if !rights.PeriodOpen && role.CanManage() {
				existing, err := s.repo.HasEmploymentHistory(ctx, s.tenant, own)
				if err != nil {
					return err
				}
				full = !existing
			}
			for _, b := range rights.Bases {
				if b.Department != "" && len(rights.Sources("assign_enterprise", []string{b.Department})) > 0 {
					roots = append(roots, b.Department)
				}
			}
			if !full && len(roots) == 0 {
				return denied
			}
		}
		result, err = s.repo.WorkHistory(ctx, s.tenant, s.employee, full, roots)
		if err == nil && full {
			err = s.resolveHistoryActors(ctx, result)
		}
		if err == nil && len(result) == 0 {
			if !full {
				return denied
			}
			_, err = s.repo.Get(ctx, s.tenant, s.employee)
		}
		return err
	})
	return result, err
}

func employeeHistory(_ http.ResponseWriter, r *http.Request, s employeeSession) (any, error) {
	limit, offset, err := platform.Pagination(r)
	if err != nil {
		return nil, err
	}
	items, err := s.history(r.Context(), false)
	return historyPage(items, limit, offset), err
}

func (h employeeWorkspaceHTTP) personalHistory(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	limit, offset, err := platform.Pagination(r)
	if err != nil {
		platform.WriteError(w, r, err)
		return
	}
	selected := r.URL.Query().Get("enterpriseId")
	if selected != "" {
		id, e := uuid.Parse(selected)
		if e != nil {
			platform.WriteError(w, r, platform.Fail(400, "invalid_enterprise", "Проверьте выбранное предприятие."))
			return
		}
		selected = id.String()
	}
	// The current participation registry drops former workplaces on dismissal.
	ctx := r.Context()
	ids, err := h.workspaces.ReadyIDs(ctx)
	if err != nil {
		platform.WriteError(w, r, err)
		return
	}
	enterprises := []contracts.WorkOption{}
	var items []contracts.WorkHistory
	for _, id := range ids {
		if selected != "" && id != selected {
			continue
		}
		session, e := h.session(ctx, id)
		if e != nil {
			platform.WriteError(w, r, e)
			return
		}
		rows, e := session.history(ctx, true)
		session.workspace.DB.Pool.Close()
		if e != nil {
			platform.WriteError(w, r, e)
			return
		}
		if len(rows) > 0 {
			enterprise := rows[0].EnterpriseId
			enterprises = append(enterprises, contracts.WorkOption{Id: enterprise, EnterpriseId: enterprise, Name: session.workspace.Name, Archived: &session.workspace.Archived})
			items = append(items, rows...)
		}
	}
	slices.SortStableFunc(items, func(a, b contracts.WorkHistory) int {
		x, y := a.Period.Dates.StartedAt, b.Period.Dates.StartedAt
		if x == nil && y != nil {
			return 1
		}
		if x != nil && y == nil {
			return -1
		}
		if x != nil && !x.Equal(*y) {
			return y.Compare(*x)
		}
		return strings.Compare(a.Period.Id.String(), b.Period.Id.String())
	})
	page := historyPage(items, limit, offset)
	page.Enterprises = &enterprises
	platform.JSON(w, 200, page)
}

// Account subjects stay inside Core. Resolve people only within this workplace.
func (s employeeSession) resolveHistoryActors(ctx context.Context, history []contracts.WorkHistory) error {
	names := map[string]*string{}
	for _, period := range history {
		if period.Events == nil {
			continue
		}
		for i := range *period.Events {
			event := &(*period.Events)[i]
			for _, field := range []**string{&event.Initiator, &event.CompletedBy} {
				if *field == nil {
					continue
				}
				subject := **field
				if name, ok := names[subject]; ok {
					*field = name
					continue
				}
				employee, err := s.members.EmployeeForIdentity(ctx, s.tenant, s.members.Issuer, subject)
				if err != nil {
					return err
				}
				var name *string
				if employee != "" {
					actor, err := s.repo.Get(ctx, s.tenant, employee)
					if err != nil {
						return err
					}
					name = &actor.FullName
				} else {
					owner, err := s.repo.Owns(ctx, s.tenant, s.members.Issuer, subject)
					if err != nil {
						return err
					}
					if owner {
						label := "Владелец"
						name = &label
					}
				}
				names[subject] = name
				*field = name
			}
		}
	}
	return nil
}
