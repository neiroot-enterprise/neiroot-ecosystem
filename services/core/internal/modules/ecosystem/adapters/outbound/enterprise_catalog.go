package outbound

import (
	"context"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"neiroot/internal/platform/storage"
	app "neiroot/services/core/internal/modules/ecosystem/application"
	"neiroot/services/core/internal/modules/ecosystem/domain"
)

type EnterpriseCatalogs struct {
	Registry *storage.DB
	Node     string
}

// The catalog uses the same restricted runtime credentials as the registry on this node.
func (s EnterpriseCatalogs) WithinWorkspace(ctx context.Context, issuer, subject, enterpriseID string, use func(app.CatalogService) error) error {
	return pgx.BeginFunc(ctx, s.Registry.Pool, func(tx pgx.Tx) error {
		personalID, err := personalCatalogID(ctx, tx, issuer, subject)
		if err != nil {
			return err
		}
		business := domain.CatalogItem{ID: enterpriseID}
		var database, node string
		var version int64
		// Keep the business state stable while the workspace operation uses it.
		err = tx.QueryRow(ctx, `SELECT name, archived, created_at, database_name, node_id, schema_version
			FROM ecosystem.enterprise_registry WHERE ecosystem_id=$1 AND id=$2 AND schema_version IS NOT NULL FOR SHARE`, personalID, enterpriseID).
			Scan(&business.Name, &business.Archived, &business.CreatedAt, &database, &node, &version)
		if errors.Is(err, pgx.ErrNoRows) {
			return app.ErrWorkspaceNotFound
		}
		if err != nil {
			return err
		}
		if node != s.Node || version < workspaceSchemaVersion {
			return errors.New("workspace is unavailable on this node")
		}
		config := s.Registry.Pool.Config()
		config.ConnConfig.Database = database
		pool, err := pgxpool.NewWithConfig(ctx, config)
		if err != nil {
			return err
		}
		defer pool.Close()
		db := &storage.DB{Pool: pool}
		return use(app.CatalogService{
			Repo: &Repository{DB: db, workspaceBusiness: &business}, Tx: db,
			Access: catalogAccess(func(ctx context.Context, tenant, subject string) error {
				var owner bool
				err := db.Q(ctx).QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM ecosystem.ownership WHERE enterprise_id=$1 AND issuer=$2 AND subject=$3)`, tenant, issuer, subject).Scan(&owner)
				if err == nil && !owner {
					err = app.ErrWorkspaceNotFound
				}
				return err
			}),
		})
	})
}

func (s EnterpriseCatalogs) PersonalCatalog(ctx context.Context, issuer, subject string) (app.CatalogService, string, error) {
	db := s.Registry
	tenant, err := personalCatalogID(ctx, db.Pool, issuer, subject)
	if err != nil {
		return app.CatalogService{}, "", err
	}
	return app.CatalogService{
		Repo: &Repository{DB: db, personalCatalog: true}, Tx: db,
		Access: catalogAccess(func(ctx context.Context, tenant, subject string) error {
			id, err := personalCatalogID(ctx, db.Q(ctx), issuer, subject)
			if err == nil && id != tenant {
				err = app.ErrWorkspaceNotFound
			}
			return err
		}),
	}, tenant, nil
}

type catalogAccess func(context.Context, string, string) error

func (authorize catalogAccess) Authorize(ctx context.Context, tenant, subject string, _ bool) error {
	return authorize(ctx, tenant, subject)
}

func personalCatalogID(ctx context.Context, db storage.Executor, issuer, subject string) (string, error) {
	if issuer == "" || subject == "" {
		return "", app.ErrEnterpriseIdentityRequired
	}
	var id string
	err := db.QueryRow(ctx, `SELECT id::text FROM ecosystem.personal_ecosystems WHERE issuer=$1 AND subject=$2 AND name IS NOT NULL`, issuer, subject).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", app.ErrEnterpriseOnboardingRequired
	}
	if err != nil {
		return "", fmt.Errorf("load completed personal ecosystem: %w", err)
	}
	return id, nil
}
