-- +goose Up
CREATE TABLE settings.invitation_registrations (
    tenant_id uuid NOT NULL,
    employee_id uuid NOT NULL,
    operation_id uuid NOT NULL REFERENCES settings.invitations(id),
    last_name text NOT NULL,
    first_name text NOT NULL,
    middle_name text NOT NULL,
    full_name text NOT NULL,
    phone text NOT NULL,
    email text NOT NULL,
    subject text,
    PRIMARY KEY (tenant_id, employee_id),
    FOREIGN KEY (tenant_id, employee_id) REFERENCES settings.memberships(tenant_id, employee_id)
);

ALTER TABLE settings.invitation_registrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE settings.invitation_registrations FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON settings.invitation_registrations
    USING (tenant_id::text = current_setting('app.tenant_id', true));
GRANT SELECT, INSERT, UPDATE, DELETE ON settings.invitation_registrations TO core_app;

-- +goose Down
DROP TABLE settings.invitation_registrations;
