-- +goose Up
ALTER TABLE ecosystem.assignment_operations
    ADD COLUMN record_rejection boolean NOT NULL DEFAULT false,
    ADD COLUMN rejection_code text NOT NULL DEFAULT '',
    ADD COLUMN rejection_message text NOT NULL DEFAULT '';

-- +goose Down
ALTER TABLE ecosystem.assignment_operations DROP COLUMN rejection_message, DROP COLUMN rejection_code, DROP COLUMN record_rejection;
