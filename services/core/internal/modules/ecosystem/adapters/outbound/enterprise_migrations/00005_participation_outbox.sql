-- +goose Up
CREATE TABLE settings.participation_outbox (
    tenant_id uuid NOT NULL,
    employee_id uuid NOT NULL,
    issuer text NOT NULL,
    subject text NOT NULL,
    role text NOT NULL CHECK (role IN ('admin', 'user')),
    PRIMARY KEY (tenant_id, employee_id),
    FOREIGN KEY (tenant_id, employee_id) REFERENCES settings.memberships(tenant_id, employee_id)
);
ALTER TABLE settings.participation_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE settings.participation_outbox FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON settings.participation_outbox
    USING (tenant_id::text = current_setting('app.tenant_id', true));
GRANT SELECT, INSERT, UPDATE, DELETE ON settings.participation_outbox TO core_app;

-- +goose Down
DROP TABLE settings.participation_outbox;
