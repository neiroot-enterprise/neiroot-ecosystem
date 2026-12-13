-- +goose Up
ALTER TABLE ecosystem.assignment_operations DROP CONSTRAINT assignment_operations_state_check;
ALTER TABLE ecosystem.assignment_operations ADD CONSTRAINT assignment_operations_state_check
    CHECK (state IN ('awaiting_invitation', 'awaiting_account', 'target_assigned', 'completed', 'stopped'));

-- +goose Down
ALTER TABLE ecosystem.assignment_operations DROP CONSTRAINT assignment_operations_state_check;
ALTER TABLE ecosystem.assignment_operations ADD CONSTRAINT assignment_operations_state_check
    CHECK (state IN ('awaiting_invitation', 'awaiting_account', 'target_assigned', 'completed'));
