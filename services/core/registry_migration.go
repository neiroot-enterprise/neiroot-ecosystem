package main

import (
	"context"
	"github.com/jackc/pgx/v5"
	"neiroot/internal/platform/storage"
)

// Both branches shipped registry version 11. Goose would skip the photo
// column on a work-profile database, but version 12 already references it.
// Complete only this known variant without rewriting the Goose ledger.
func migrateRegistry(ctx context.Context, url string) error {
	conn, err := pgx.Connect(ctx, url)
	if err != nil {
		return err
	}
	_, err = conn.Exec(ctx, `DO $bridge$
 BEGIN
  IF to_regclass('public.goose_db_version') IS NOT NULL AND EXISTS (
   SELECT FROM information_schema.columns WHERE table_schema='ecosystem'
    AND table_name='personal_ecosystems' AND column_name='work_profile' AND data_type='jsonb'
  ) AND NOT EXISTS (
   SELECT FROM information_schema.columns WHERE table_schema='ecosystem'
    AND table_name='personal_ecosystems' AND column_name='profile_photo'
  ) THEN
   IF (SELECT max(version_id) FROM public.goose_db_version WHERE is_applied)=11 THEN
    ALTER TABLE ecosystem.personal_ecosystems ADD COLUMN IF NOT EXISTS profile_photo text
     CHECK (length(profile_photo) <= 32000);
   ELSE
    RAISE EXCEPTION 'Unexpected registry version for legacy work profile';
   END IF;
  END IF;
 END $bridge$`)
	conn.Close(ctx)
	if err != nil {
		return err
	}
	return storage.Migrate(url, migrations)
}
