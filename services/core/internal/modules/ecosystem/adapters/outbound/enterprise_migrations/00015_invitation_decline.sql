-- +goose Up
ALTER TABLE settings.invitations ADD COLUMN declined_by text CHECK (declined_by IS NULL OR revoked_at IS NOT NULL);
CREATE INDEX invitation_registration_subject ON settings.invitation_registrations(subject) WHERE subject IS NOT NULL;
-- +goose Down
DROP INDEX settings.invitation_registration_subject;
ALTER TABLE settings.invitations DROP COLUMN declined_by;
