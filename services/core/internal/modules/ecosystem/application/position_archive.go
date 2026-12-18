package application

import (
	"context"
	"neiroot/services/core/internal/modules/ecosystem/domain"
)

type Position struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	Archived bool   `json:"archived"`
}

type PositionPage struct {
	Items         []Position `json:"items"`
	CategoryTotal int        `json:"categoryTotal"`
	Total         int        `json:"total"`
	Limit         int        `json:"limit"`
	Offset        int        `json:"offset"`
}

type PositionCatalogRepository interface {
	ActivePositionNameTaken(context.Context, string, string, string) (bool, error)
	ListPositions(context.Context, CatalogCommand) (PositionPage, error)
	GetPosition(context.Context, string, string) (Position, error)
	ReadEmploymentCommand(context.Context, string, string, string, string, any) (bool, error)
	SaveEmploymentCommand(context.Context, string, string, string, string, string, any) error
	PositionForArchive(context.Context, string, string) (Position, bool, error)
	MarkPositionArchived(context.Context, string, string) error
	WritePosition(context.Context, string, string, string, string) (Position, error)
}

func (s *CatalogService) changePosition(ctx context.Context, q CatalogCommand) (Position, error) {
	var p Position
	if len(q.Key) < 16 || len(q.Key) > 100 {
		return p, catalogError(400, "idempotency_required", "Необходим ключ повторной отправки.")
	}
	fingerprint := "position-" + q.Action + ":" + q.ID
	var name string
	if q.Action == "create" || q.Action == "update" {
		if q.Input.Name == nil {
			return p, catalogError(422, "invalid_name", "Укажите название должности.")
		}
		var err error
		name, err = domain.Name(*q.Input.Name)
		if err != nil {
			return p, catalogError(422, "invalid_name", err.Error())
		}
		fingerprint += ":" + name
	}
	found, err := s.Positions.ReadEmploymentCommand(ctx, q.Tenant, q.Subject, q.Key, fingerprint, &p)
	if err != nil || found {
		return p, err
	}
	if q.Action == "archive" {
		var occupied bool
		p, occupied, err = s.Positions.PositionForArchive(ctx, q.Tenant, q.ID)
		if err != nil {
			return p, err
		}
		if occupied {
			return p, catalogError(409, "position_in_use", "На должность есть действующее назначение. Сначала снимите или замените его.")
		}
		if !p.Archived {
			err = s.Positions.MarkPositionArchived(ctx, q.Tenant, q.ID)
			p.Archived = true
		}
	} else {
		// CatalogLock serializes name checks and writes for this enterprise.
		candidate := name
		if q.Action == "restore" {
			existing, err := s.Positions.GetPosition(ctx, q.Tenant, q.ID)
			if err != nil {
				return p, err
			}
			candidate = existing.Name
		}
		taken, checkErr := s.Positions.ActivePositionNameTaken(ctx, q.Tenant, q.ID, candidate)
		if checkErr != nil {
			return p, checkErr
		}
		if taken {
			return p, catalogError(409, "position_name_taken", "В этом предприятии уже есть действующая должность с таким названием.")
		}
		p, err = s.Positions.WritePosition(ctx, q.Tenant, q.ID, q.Action, name)
	}
	if err != nil {
		return p, err
	}
	return p, s.Positions.SaveEmploymentCommand(ctx, q.Tenant, q.Subject, q.Key, "position_"+q.Action, fingerprint, p)
}
