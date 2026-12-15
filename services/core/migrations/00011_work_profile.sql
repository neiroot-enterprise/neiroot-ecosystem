-- +goose Up
-- Existing workplace records remain local until their owner confirms changes.
ALTER TABLE ecosystem.personal_ecosystems ADD COLUMN work_profile jsonb;

-- +goose Down
ALTER TABLE ecosystem.personal_ecosystems DROP COLUMN work_profile;
