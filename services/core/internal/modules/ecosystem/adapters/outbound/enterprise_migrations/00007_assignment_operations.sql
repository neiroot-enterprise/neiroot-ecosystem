-- +goose Up
CREATE TABLE ecosystem.assignment_operations (
    tenant_id uuid NOT NULL,
    operation_id uuid NOT NULL,
    actor text NOT NULL,
    request jsonb NOT NULL,
    target_employee_id uuid,
    state text NOT NULL CHECK (state IN ('awaiting_invitation', 'target_assigned', 'completed')),
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, operation_id)
);
ALTER TABLE ecosystem.assignment_operations ENABLE ROW LEVEL SECURITY;
ALTER TABLE ecosystem.assignment_operations FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON ecosystem.assignment_operations
    USING (tenant_id::text = current_setting('app.tenant_id', true));
GRANT SELECT, INSERT, UPDATE ON ecosystem.assignment_operations TO core_app;

-- +goose Down
DROP TABLE ecosystem.assignment_operations;
