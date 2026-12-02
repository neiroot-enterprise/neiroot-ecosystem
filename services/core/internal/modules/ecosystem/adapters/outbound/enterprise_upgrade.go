package outbound

import (
	"context"
	"fmt"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/stdlib"
)

const ecosystemSchemaVersion = 2

// UpgradePublishedEcosystemSchemas upgrades ready workspaces before the new Core starts.
// Unpublished workspaces are migrated by normal provisioning when it resumes.
func (d EnterpriseDatabases) UpgradePublishedEcosystemSchemas(ctx context.Context, registry *pgx.Conn) error {
	rows, err := registry.Query(ctx, `SELECT id::text FROM ecosystem.enterprise_registry
		WHERE schema_version < $1 ORDER BY id`, ecosystemSchemaVersion)
	if err != nil {
		return err
	}
	ids, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return err
	}
	for _, id := range ids {
		if err := d.upgradeEcosystemSchema(ctx, registry, id); err != nil {
			return fmt.Errorf("upgrade enterprise %s: %w", id, err)
		}
	}
	return nil
}

func (d EnterpriseDatabases) upgradeEcosystemSchema(ctx context.Context, registry *pgx.Conn, id string) error {
	return pgx.BeginFunc(ctx, registry, func(tx pgx.Tx) error {
		var database, node string
		var version int64
		if err := tx.QueryRow(ctx, `SELECT database_name,node_id,schema_version
			FROM ecosystem.enterprise_registry WHERE id=$1 FOR UPDATE`, id).Scan(&database, &node, &version); err != nil {
			return err
		}
		if version >= ecosystemSchemaVersion {
			return nil
		}
		if d.AdminURL == "" || node != d.Node {
			return fmt.Errorf("enterprise database node %q unavailable", node)
		}
		cfg, err := pgx.ParseConfig(d.AdminURL)
		if err != nil {
			return err
		}
		cfg.Database = database
		db := stdlib.OpenDB(*cfg)
		defer db.Close()
		provider, err := enterpriseMigrationProvider(db)
		if err != nil {
			return err
		}
		current, err := provider.GetDBVersion(ctx)
		if err != nil {
			return err
		}
		// A retry after committing the workspace can find the renamed schema.
		ownership := "SELECT enterprise_id::text FROM ecosystem.ownership"
		if current < ecosystemSchemaVersion {
			ownership = "SELECT enterprise_id::text FROM company.ownership"
		}
		var ownerEnterprise string
		if err := db.QueryRowContext(ctx, ownership).Scan(&ownerEnterprise); err != nil {
			return err
		}
		if ownerEnterprise != id {
			return fmt.Errorf("workspace enterprise identity mismatch")
		}
		if _, err := provider.UpTo(ctx, ecosystemSchemaVersion); err != nil {
			return err
		}
		applied, err := provider.GetDBVersion(ctx)
		if err != nil {
			return err
		}
		_, err = tx.Exec(ctx, `UPDATE ecosystem.enterprise_registry SET schema_version=$2 WHERE id=$1`, id, applied)
		return err
	})
}
