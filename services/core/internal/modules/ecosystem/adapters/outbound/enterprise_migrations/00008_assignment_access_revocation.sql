-- +goose Up
ALTER TABLE settings.memberships ADD COLUMN access_revoked boolean NOT NULL DEFAULT false;
ALTER TABLE settings.participation_outbox ADD COLUMN access_revoked boolean NOT NULL DEFAULT false;

-- +goose Down
ALTER TABLE settings.participation_outbox DROP COLUMN access_revoked;
ALTER TABLE settings.memberships DROP COLUMN access_revoked;
