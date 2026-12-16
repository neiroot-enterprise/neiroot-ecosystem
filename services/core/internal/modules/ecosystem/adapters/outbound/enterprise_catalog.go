package outbound

import (
	"context"
	"errors"
	"fmt"
	"net"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"

	"neiroot/internal/platform/storage"
	app "neiroot/services/core/internal/modules/ecosystem/application"
	"neiroot/services/core/internal/modules/ecosystem/domain"
)

type EnterpriseCatalogs struct {
	DepartmentEditor func(*storage.DB, string, app.CatalogCommand) app.DepartmentCatalogAccess
	Registry         *storage.DB
	Node             string
	mu               sync.Mutex
	known            map[workspaceOwner]workspaceRoute
}

type workspaceOwner struct {
	issuer, subject, enterpriseID string
}

type workspaceRoute struct {
	database string
	business domain.CatalogItem
}

const (
	knownWorkspaceLimit = 1024
	registryReadTimeout = time.Second
)

func (s *EnterpriseCatalogs) WithinWorkspace(ctx context.Context, issuer string, command app.CatalogCommand, allowRegistryFallback bool, use func(app.CatalogService) error) error {
	owner := workspaceOwner{issuer: issuer, subject: command.Subject, enterpriseID: command.BusinessID}
	delegated := (command.EditsWorkspaceCatalog() || command.Kind == "positions" || allowRegistryFallback) && s.DepartmentEditor != nil
	route, known := s.knownRoute(owner)
	lookupCtx := ctx
	cancel := func() {}
	if allowRegistryFallback && known {
		lookupCtx, cancel = context.WithTimeout(ctx, registryReadTimeout)
	}
	tx, current, err := s.lookupWorkspace(lookupCtx, owner, delegated)
	cancel()
	if err != nil {
		if !registryUnavailable(err) {
			if ctx.Err() == nil {
				s.forgetRoute(owner)
			}
			return err
		}
		if allowRegistryFallback && ctx.Err() == nil {
			if route, ok := s.knownRoute(owner); ok {
				return s.openWorkspace(ctx, owner, route, true, nil, use)
			}
		}
		return err
	}
	defer tx.Rollback(ctx)

	if known && route.database != current.database {
		s.forgetRoute(owner)
	}
	var editor func(*storage.DB) app.DepartmentCatalogAccess
	if delegated {
		editor = func(db *storage.DB) app.DepartmentCatalogAccess { return s.DepartmentEditor(db, issuer, command) }
	}
	if err := s.openWorkspace(ctx, owner, current, false, editor, use); err != nil {
		if errors.Is(err, app.ErrWorkspaceNotFound) {
			s.forgetRoute(owner)
		}
		return err
	}
	if allowRegistryFallback {
		// Record the route while the registry row is still locked against relocation.
		s.rememberRoute(owner, current)
	}
	return tx.Commit(ctx)
}

func (s *EnterpriseCatalogs) lookupWorkspace(ctx context.Context, owner workspaceOwner, delegated bool) (pgx.Tx, workspaceRoute, error) {
	var route workspaceRoute
	tx, err := s.Registry.Pool.Begin(ctx)
	if err != nil {
		return nil, route, err
	}
	personalID, err := personalCatalogID(ctx, tx, owner.issuer, owner.subject)
	if err != nil {
		tx.Rollback(ctx)
		return nil, route, err
	}
	route.business.ID = owner.enterpriseID
	var node string
	var version int64
	// Keep the business state stable while the workspace operation uses it.
	if delegated {
		if _, err = tx.Exec(ctx, "SELECT set_config('app.tenant_id',$1,true)", personalID); err != nil {
			tx.Rollback(ctx)
			return nil, route, err
		}
	}
	err = tx.QueryRow(ctx, `SELECT name, archived, created_at, database_name, node_id, schema_version
		FROM ecosystem.enterprise_registry WHERE (ecosystem_id=$1 OR ($3 AND EXISTS (SELECT 1 FROM ecosystem.enterprise_participations p WHERE p.ecosystem_id=$1 AND p.enterprise_id=$2))) AND id=$2 AND schema_version IS NOT NULL FOR SHARE`, personalID, owner.enterpriseID, delegated).
		Scan(&route.business.Name, &route.business.Archived, &route.business.CreatedAt, &route.database, &node, &version)
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		err = app.ErrWorkspaceNotFound
	case err == nil && (node != s.Node || version < workspaceSchemaVersion):
		err = errors.New("workspace is unavailable on this node")
	}
	if err != nil {
		tx.Rollback(ctx)
		return nil, route, err
	}
	return tx, route, nil
}

func (s *EnterpriseCatalogs) openWorkspace(ctx context.Context, owner workspaceOwner, route workspaceRoute, readOnly bool, editor func(*storage.DB) app.DepartmentCatalogAccess, use func(app.CatalogService) error) error {
	// The catalog uses the same restricted runtime credentials as the registry on this node.
	config := s.Registry.Pool.Config()
	config.ConnConfig.Database = route.database
	pool, err := pgxpool.NewWithConfig(ctx, config)
	if err != nil {
		return err
	}
	defer pool.Close()
	db := &storage.DB{Pool: pool}
	catalog := app.CatalogService{
		Positions: &Repository{DB: db, workspaceBusiness: &route.business},
		Repo:      &Repository{DB: db, workspaceBusiness: &route.business}, Tx: db,
		Access: catalogAccess(func(ctx context.Context, tenant, subject string, write bool) error {
			if readOnly && write {
				return errors.New("workspace changes require the registry")
			}
			if !write && !readOnly && !route.business.Archived && editor != nil {
				return editor(db).Authorize(ctx, tenant, subject, false)
			}
			var authorized bool
			err := db.Q(ctx).QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM ecosystem.ownership WHERE enterprise_id=$1 AND issuer=$2 AND subject=$3)`, tenant, owner.issuer, subject).Scan(&authorized)
			if err == nil && !authorized {
				return app.ErrWorkspaceNotFound
			}
			return err
		}),
	}
	if editor != nil {
		catalog.DepartmentEditAccess = editor(db)
	}
	return use(catalog)
}

func (s *EnterpriseCatalogs) knownRoute(owner workspaceOwner) (workspaceRoute, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	route, ok := s.known[owner]
	return route, ok
}

func (s *EnterpriseCatalogs) rememberRoute(owner workspaceOwner, route workspaceRoute) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.known == nil {
		s.known = make(map[workspaceOwner]workspaceRoute)
	}
	if _, exists := s.known[owner]; !exists && len(s.known) >= knownWorkspaceLimit {
		for key := range s.known {
			delete(s.known, key)
			break
		}
	}
	s.known[owner] = route
}

func (s *EnterpriseCatalogs) forgetRoute(owner workspaceOwner) {
	s.mu.Lock()
	defer s.mu.Unlock()
	delete(s.known, owner)
}

func registryUnavailable(err error) bool {
	var postgresError *pgconn.PgError
	var connectError *pgconn.ConnectError
	if errors.As(err, &postgresError) {
		switch postgresError.Code {
		case "57P01", "57P02", "57P03": // Shutdown, crash, or startup.
			return true
		case "55000": // A database can refuse new connections during maintenance.
			return errors.As(err, &connectError)
		default:
			return strings.HasPrefix(postgresError.Code, "08")
		}
	}
	var networkError net.Error
	return errors.Is(err, context.DeadlineExceeded) || errors.As(err, &connectError) ||
		errors.As(err, &networkError) || pgconn.SafeToRetry(err)
}

func (s *EnterpriseCatalogs) PersonalCatalog(ctx context.Context, issuer, subject string) (app.CatalogService, string, error) {
	db := s.Registry
	tenant, err := personalCatalogID(ctx, db.Pool, issuer, subject)
	if err != nil {
		return app.CatalogService{}, "", err
	}
	return app.CatalogService{
		Repo: &Repository{DB: db, personalCatalog: true}, Tx: db,
		Access: catalogAccess(func(ctx context.Context, tenant, subject string, _ bool) error {
			id, err := personalCatalogID(ctx, db.Q(ctx), issuer, subject)
			if err == nil && id != tenant {
				err = app.ErrWorkspaceNotFound
			}
			return err
		}),
	}, tenant, nil
}

type catalogAccess func(context.Context, string, string, bool) error

func (authorize catalogAccess) Authorize(ctx context.Context, tenant, subject string, write bool) error {
	return authorize(ctx, tenant, subject, write)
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
