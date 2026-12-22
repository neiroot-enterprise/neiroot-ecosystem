-- +goose Up
-- Version 15 was applied independently on the invitations and work history branches.
-- Preserve the installed objects and complete the missing half in this transaction.
-- +goose StatementBegin
DO $migration$
BEGIN
  IF NOT EXISTS (SELECT FROM information_schema.columns WHERE table_schema='settings' AND table_name='work_restrictions' AND column_name='suspended_by') THEN
    -- Existing restrictions originate from dismissal operations.
    ALTER TABLE settings.work_restrictions
        ADD COLUMN suspended_by text,
        ADD COLUMN released_by text,
        ADD CONSTRAINT manual_work_release CHECK (released_by IS NULL OR (suspended_by IS NOT NULL AND released_at IS NOT NULL));
    CREATE UNIQUE INDEX one_manual_work_pause ON settings.work_restrictions(tenant_id,period_id)
        WHERE suspended_by IS NOT NULL AND released_at IS NULL;
  END IF;
END
$migration$;
-- +goose StatementEnd

-- +goose Down
DROP INDEX settings.one_manual_work_pause;
ALTER TABLE settings.work_restrictions DROP COLUMN released_by, DROP COLUMN suspended_by;
