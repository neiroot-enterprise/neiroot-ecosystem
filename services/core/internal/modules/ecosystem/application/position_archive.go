package application

import "context"

type Position struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	Archived bool   `json:"archived"`
}

type PositionArchiveRepository interface {
	ArchivedPositionResult(context.Context, string, string, string, string) (*Position, error)
	SavePositionResult(context.Context, string, string, string, Position) error
	PositionForArchive(context.Context, string, string) (Position, bool, error)
	MarkPositionArchived(context.Context, string, string) error
}

func (s *CatalogService) archivePosition(ctx context.Context, q CatalogCommand) (Position, error) {
	var empty Position
	if len(q.Key) < 16 || len(q.Key) > 100 {
		return empty, catalogError(400, "idempotency_required", "Необходим ключ повторной отправки.")
	}
	prior, err := s.Positions.ArchivedPositionResult(ctx, q.Tenant, q.Subject, q.Key, q.ID)
	if err != nil {
		return empty, err
	}
	if prior != nil {
		return *prior, nil
	}
	p, occupied, err := s.Positions.PositionForArchive(ctx, q.Tenant, q.ID)
	if err != nil {
		return empty, err
	}
	if occupied {
		return empty, catalogError(409, "position_in_use", "На должность есть действующее назначение. Сначала снимите или замените его.")
	}
	if !p.Archived {
		if err = s.Positions.MarkPositionArchived(ctx, q.Tenant, q.ID); err != nil {
			return empty, err
		}
		p.Archived = true
	}
	return p, s.Positions.SavePositionResult(ctx, q.Tenant, q.Subject, q.Key, p)
}
