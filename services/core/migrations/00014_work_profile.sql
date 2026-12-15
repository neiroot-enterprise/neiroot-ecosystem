-- +goose Up
-- Existing workplace records remain local until their owner confirms changes.
ALTER TABLE ecosystem.personal_ecosystems ADD COLUMN IF NOT EXISTS work_profile jsonb;

-- +goose Down
-- The column may predate version 14. Preserve confirmed profile data.
SELECT 1;
