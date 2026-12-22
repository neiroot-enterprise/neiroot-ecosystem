package outbound

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"neiroot/internal/platform"
	"neiroot/internal/platform/storage"
)

type EmployeeWorkspace struct {
	DB       *storage.DB
	Name     string
	Archived bool
}

type EmployeeWorkspaces struct {
	Registry *storage.DB
	Node     string
}

func (s EmployeeWorkspaces) Open(ctx context.Context, id string) (EmployeeWorkspace, error) {
	var workspace EmployeeWorkspace
	var database, node string
	var version int64
	err := s.Registry.Pool.QueryRow(ctx, `SELECT name,archived,database_name,node_id,schema_version
		FROM ecosystem.enterprise_registry WHERE id=$1 AND schema_version IS NOT NULL`, id).
		Scan(&workspace.Name, &workspace.Archived, &database, &node, &version)
	if errors.Is(err, pgx.ErrNoRows) {
		return workspace, platform.Fail(404, "enterprise_not_found", "Предприятие не найдено.")
	}
	if err != nil {
		return workspace, err
	}
	if node != s.Node || version < workspaceSchemaVersion {
		return workspace, platform.Fail(503, "workspace_unavailable", "База предприятия временно недоступна.")
	}
	cfg := s.Registry.Pool.Config()
	cfg.ConnConfig.Database = database
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		return workspace, err
	}
	workspace.DB = &storage.DB{Pool: pool}
	return workspace, nil
}

func (s EmployeeWorkspaces) ReadyIDs(ctx context.Context) ([]string, error) {
	rows, err := s.Registry.Pool.Query(ctx, `SELECT id::text FROM ecosystem.enterprise_registry
		WHERE node_id=$1 AND schema_version >= $2 ORDER BY id`, s.Node, workspaceSchemaVersion)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowTo[string])
}

// ParticipationIDs provides candidates only. The caller must authorize the
// actual assignment read inside each workspace.
func (s EmployeeWorkspaces) ParticipationIDs(ctx context.Context, issuer, subject string) (map[string]bool, error) {
	var ecosystem string
	err := s.Registry.Pool.QueryRow(ctx, `SELECT id::text FROM ecosystem.personal_ecosystems
		WHERE issuer=$1 AND subject=$2`, issuer, subject).Scan(&ecosystem)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	ids := make(map[string]bool)
	err = s.Registry.Within(ctx, ecosystem, func(ctx context.Context) error {
		rows, err := s.Registry.Q(ctx).Query(ctx, `SELECT enterprise_id::text FROM ecosystem.enterprise_participations
			WHERE ecosystem_id=$1
			UNION SELECT enterprise_id::text FROM ecosystem.owned_enterprises WHERE ecosystem_id=$1`, ecosystem)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var id string
			if err := rows.Scan(&id); err != nil {
				return err
			}
			ids[id] = true
		}
		return rows.Err()
	})
	return ids, err
}

func (r WorkspaceEmployees) Owns(ctx context.Context, tenant, issuer, subject string) (bool, error) {
	var owner bool
	err := r.DB.Q(ctx).QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM ecosystem.ownership
		WHERE enterprise_id=$1 AND issuer=$2 AND subject=$3)`, tenant, issuer, subject).Scan(&owner)
	return owner, err
}

func (s EmployeeWorkspaces) PublishParticipation(ctx context.Context, enterprise, issuer, subject, role string, revoked bool) error {
	var ecosystem string
	err := s.Registry.Pool.QueryRow(ctx, `INSERT INTO ecosystem.personal_ecosystems (issuer,subject)
		VALUES($1,$2) ON CONFLICT (issuer,subject) DO UPDATE SET subject=excluded.subject RETURNING id::text`,
		issuer, subject).Scan(&ecosystem)
	if err != nil {
		return err
	}
	return s.Registry.Within(storage.SeparateTransaction(ctx), ecosystem, func(ctx context.Context) error {
		if revoked {
			if _, err := s.Registry.Q(ctx).Exec(ctx, `INSERT INTO ecosystem.former_notification_sources(ecosystem_id,enterprise_id)
 VALUES($1,$2) ON CONFLICT DO NOTHING`, ecosystem, enterprise); err != nil {
				return err
			}
			_, err := s.Registry.Q(ctx).Exec(ctx, `DELETE FROM ecosystem.enterprise_participations
				WHERE ecosystem_id=$1 AND enterprise_id=$2`, ecosystem, enterprise)
			return err
		}
		_, err := s.Registry.Q(ctx).Exec(ctx, `INSERT INTO ecosystem.enterprise_participations (ecosystem_id,enterprise_id,role)
			VALUES($1,$2,$3) ON CONFLICT (ecosystem_id,enterprise_id) DO UPDATE SET role=excluded.role`, ecosystem, enterprise, role)
		return err
	})
}

// SyncInvitationRoutes reconciles registration hints, including registrations
// created before the upgrade. A stale hint can never authorize a decision.
func (s EmployeeWorkspaces) SyncInvitationRoutes(ctx context.Context, tenant, issuer string, subjects []string) error {
	return s.Registry.Within(ctx, tenant, func(ctx context.Context) error {
		q := s.Registry.Q(ctx)
		if _, err := q.Exec(ctx, `DELETE FROM ecosystem.invitation_routes WHERE enterprise_id=$1 AND issuer=$2 AND NOT(subject=ANY($3::text[]))`, tenant, issuer, subjects); err != nil {
			return err
		}
		_, err := q.Exec(ctx, `INSERT INTO ecosystem.invitation_routes(enterprise_id,issuer,subject)
 SELECT $1,$2,unnest($3::text[]) ON CONFLICT DO NOTHING`, tenant, issuer, subjects)
		return err
	})
}
func (s EmployeeWorkspaces) InvitationWorkspaces(ctx context.Context, issuer, subject string) (ids []string, err error) {
	err = s.Registry.Within(s.Registry.ForSubject(ctx, subject), "", func(ctx context.Context) error {
		rows, e := s.Registry.Q(ctx).Query(ctx, `SELECT enterprise_id::text FROM ecosystem.invitation_routes WHERE issuer=$1 AND subject=$2 ORDER BY enterprise_id`, issuer, subject)
		if e != nil {
			return e
		}
		ids, e = pgx.CollectRows(rows, pgx.RowTo[string])
		return e
	})
	return
}
