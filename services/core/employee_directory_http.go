package main

import (
	"context"
	"errors"
	"net/http"

	"github.com/google/uuid"
	"neiroot/internal/contracts"
	"neiroot/internal/platform"
	"neiroot/internal/platform/identity"
	app "neiroot/services/core/internal/modules/ecosystem/application"
)

func (h employeeWorkspaceHTTP) listEmployeeDirectory(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	limit, offset, err := platform.Pagination(r)
	if err != nil {
		platform.WriteError(w, r, err)
		return
	}
	query := r.URL.Query()
	selected := query.Get("enterpriseId")
	if selected != "" {
		id, err := uuid.Parse(selected)
		if err != nil {
			platform.WriteError(w, r, platform.Fail(400, "invalid_enterprise", "Проверьте выбранное предприятие."))
			return
		}
		selected = id.String()
	}
	ctx := r.Context()
	subject := identity.Current(ctx).Subject
	personal, err := h.personal.Get(ctx, h.issuer, subject)
	if err != nil {
		platform.WriteError(w, r, platform.Fail(503, "ecosystem_unavailable", "Личная экосистема временно недоступна."))
		return
	}
	if personal.Name == nil {
		platform.WriteError(w, r, platform.Fail(403, "onboarding_required", "Сначала назовите личную экосистему."))
		return
	}

	var cards []app.EmployeeDirectoryCard
	for _, enterprise := range personal.Enterprises {
		if selected != "" && selected != enterprise.ID {
			continue
		}
		rows, err := h.directoryCards(ctx, enterprise.ID, subject)
		var failure *platform.Error
		if errors.As(err, &failure) && (failure.Code == "enterprise_not_found" || failure.Code == "enterprise_forbidden") {
			continue
		}
		if err != nil {
			platform.WriteError(w, r, err)
			return
		}
		cards = append(cards, rows...)
	}
	page := app.EmployeeDirectory(cards, query.Get("search"), limit, offset)
	if err := app.PhotoLookup(h.photos).AttachDirectory(ctx, cards, page); err != nil {
		platform.WriteError(w, r, platform.Fail(503, "photo_unavailable", "Не удалось загрузить фотографии."))
		return
	}
	platform.JSON(w, http.StatusOK, page)
}

func (h employeeWorkspaceHTTP) directoryCards(ctx context.Context, tenant, subject string) ([]app.EmployeeDirectoryCard, error) {
	session, err := h.session(ctx, tenant)
	if err != nil {
		return nil, err
	}
	defer session.workspace.DB.Pool.Close()
	enterprise := contracts.EmployeeDirectoryEnterprise{Id: uuid.MustParse(tenant), Name: session.workspace.Name}
	var cards []app.EmployeeDirectoryCard
	err = session.workspace.DB.Within(ctx, tenant, func(ctx context.Context) error {
		role, employee, err := session.members.Membership(ctx, tenant, subject)
		if err != nil {
			return err
		}
		if role.CanManage() {
			employee = ""
		} else if employee == "" {
			return nil
		}
		rows, err := session.repo.DirectoryCards(ctx, tenant, employee)
		if err != nil || len(rows) == 0 {
			return err
		}
		ids := make([]string, len(rows))
		for i, row := range rows {
			ids[i] = row.ID
		}
		grants, err := session.members.Grants(ctx, tenant, ids)
		if err != nil {
			return err
		}
		origins, err := session.repo.DirectoryOrigins(ctx, tenant)
		if err != nil {
			return err
		}
		for _, row := range rows {
			grant := grants[row.ID]
			if grant.AccessRevoked {
				continue
			}
			cards = append(cards, app.NewEmployeeDirectoryCard(row, app.Grant{
				Subject: grant.Subject, Role: string(grant.Role), InvitationState: grant.InvitationState,
			}, enterprise, origins[row.ID]))
		}
		return nil
	})
	return cards, err
}

func (h employeeWorkspaceHTTP) photos(ctx context.Context, subjects []string) (map[string]string, error) {
	return h.personal.Photos(ctx, h.issuer, subjects)
}
