-- +goose Up
-- Earlier workspace versions could only store an employee ID. Preserve those IDs
-- without inventing personal data or granting access to the old rows.
ALTER TABLE ecosystem.employees
    ADD COLUMN tenant_id uuid REFERENCES ecosystem.ownership(enterprise_id),
    ADD COLUMN full_name text CHECK (length(btrim(full_name)) BETWEEN 1 AND 200),
    ADD COLUMN last_name text CHECK (length(btrim(last_name)) BETWEEN 1 AND 200),
    ADD COLUMN first_name text CHECK (length(btrim(first_name)) BETWEEN 1 AND 200),
    ADD COLUMN middle_name text NOT NULL DEFAULT '' CHECK (length(middle_name) <= 200),
    ADD COLUMN phone text CHECK (phone ~ '^\+[1-9][0-9]{7,14}$'),
    ADD COLUMN email text CHECK (length(btrim(email)) BETWEEN 1 AND 254),
    ADD COLUMN access_state text CHECK (access_state IN ('pending', 'active', 'error')),
    ADD COLUMN idempotency_key text CHECK (length(idempotency_key) BETWEEN 16 AND 100),
    ADD COLUMN request_fingerprint text,
    ADD COLUMN created_at timestamptz NOT NULL DEFAULT now();

UPDATE ecosystem.employees SET tenant_id = (SELECT enterprise_id FROM ecosystem.ownership);

ALTER TABLE ecosystem.employees
    ALTER COLUMN tenant_id SET NOT NULL,
    ADD CONSTRAINT employees_tenant_id UNIQUE (tenant_id, id),
    ADD CONSTRAINT employees_request_key UNIQUE (tenant_id, idempotency_key),
    ADD CONSTRAINT employees_phone UNIQUE (tenant_id, phone),
    ADD CONSTRAINT employees_request_fingerprint
        CHECK ((idempotency_key IS NULL) = (request_fingerprint IS NULL)),
    ADD CONSTRAINT employees_profile_fields CHECK (
        (access_state IS NULL AND full_name IS NULL AND first_name IS NULL AND last_name IS NULL
            AND middle_name = '' AND phone IS NULL AND email IS NULL AND idempotency_key IS NULL)
        OR (access_state IS NOT NULL AND full_name IS NOT NULL AND first_name IS NOT NULL AND last_name IS NOT NULL
            AND (idempotency_key IS NULL OR (phone IS NOT NULL AND email IS NOT NULL)))
    );

CREATE UNIQUE INDEX employees_email ON ecosystem.employees (tenant_id, lower(email)) WHERE email IS NOT NULL;
CREATE INDEX employees_list ON ecosystem.employees (tenant_id, created_at DESC, id DESC) WHERE access_state IS NOT NULL;

CREATE SCHEMA settings;

CREATE TABLE settings.memberships (
    tenant_id uuid NOT NULL,
    employee_id uuid NOT NULL,
    issuer text,
    subject text,
    role text NOT NULL CHECK (role IN ('owner', 'admin', 'user')),
    PRIMARY KEY (tenant_id, employee_id),
    UNIQUE (tenant_id, issuer, subject),
    FOREIGN KEY (tenant_id, employee_id) REFERENCES ecosystem.employees(tenant_id, id),
    CHECK ((issuer IS NULL AND subject IS NULL) OR
           (issuer IS NOT NULL AND btrim(issuer) <> '' AND subject IS NOT NULL AND btrim(subject) <> '')),
    CHECK (role <> 'owner' OR subject IS NOT NULL)
);
CREATE UNIQUE INDEX memberships_one_owner ON settings.memberships (tenant_id) WHERE role = 'owner';

CREATE TABLE settings.invitations (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL,
    employee_id uuid NOT NULL,
    token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
    token_ciphertext bytea,
    email text NOT NULL CHECK (length(btrim(email)) BETWEEN 1 AND 254),
    expires_at timestamptz NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    accepted_by text,
    accepted_issuer text,
    revoked_at timestamptz,
    FOREIGN KEY (tenant_id, employee_id) REFERENCES settings.memberships(tenant_id, employee_id),
    CHECK ((accepted_by IS NULL) = (accepted_issuer IS NULL)),
    CHECK (accepted_by IS NULL OR revoked_at IS NULL),
    CHECK (token_ciphertext IS NULL OR (accepted_by IS NULL AND revoked_at IS NULL)),
    CHECK (expires_at > created_at)
);
CREATE INDEX invitations_employee ON settings.invitations (tenant_id, employee_id, created_at DESC, id DESC);
CREATE UNIQUE INDEX invitations_one_pending ON settings.invitations (tenant_id, employee_id)
    WHERE accepted_by IS NULL AND revoked_at IS NULL;

ALTER TABLE ecosystem.departments ADD CONSTRAINT departments_tenant_id UNIQUE (tenant_id, id);

CREATE TABLE ecosystem.enterprise_employee_assignments (
    tenant_id uuid NOT NULL,
    employee_id uuid NOT NULL,
    PRIMARY KEY (tenant_id, employee_id),
    FOREIGN KEY (tenant_id, employee_id) REFERENCES ecosystem.employees(tenant_id, id)
);

CREATE TABLE ecosystem.department_employee_assignments (
    tenant_id uuid NOT NULL,
    employee_id uuid NOT NULL,
    department_id uuid NOT NULL,
    PRIMARY KEY (tenant_id, employee_id, department_id),
    FOREIGN KEY (tenant_id, employee_id) REFERENCES ecosystem.enterprise_employee_assignments ON DELETE CASCADE,
    FOREIGN KEY (tenant_id, department_id) REFERENCES ecosystem.departments(tenant_id, id)
);
CREATE INDEX department_employee_assignments_department
    ON ecosystem.department_employee_assignments (tenant_id, department_id, employee_id);

ALTER TABLE ecosystem.employees ENABLE ROW LEVEL SECURITY;
ALTER TABLE ecosystem.employees FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON ecosystem.employees
    USING (tenant_id::text = current_setting('app.tenant_id', true));

ALTER TABLE settings.memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE settings.memberships FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON settings.memberships
    USING (tenant_id::text = current_setting('app.tenant_id', true));

ALTER TABLE settings.invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE settings.invitations FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON settings.invitations
    USING (tenant_id::text = current_setting('app.tenant_id', true));
CREATE POLICY invitation_lookup ON settings.invitations FOR SELECT
    USING (token_hash = current_setting('app.invitation_hash', true));

ALTER TABLE ecosystem.enterprise_employee_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE ecosystem.enterprise_employee_assignments FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON ecosystem.enterprise_employee_assignments
    USING (tenant_id::text = current_setting('app.tenant_id', true));

ALTER TABLE ecosystem.department_employee_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE ecosystem.department_employee_assignments FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON ecosystem.department_employee_assignments
    USING (tenant_id::text = current_setting('app.tenant_id', true));

GRANT USAGE ON SCHEMA settings TO core_app;
GRANT INSERT, UPDATE ON ecosystem.employees TO core_app;
GRANT SELECT, INSERT, UPDATE ON settings.memberships, settings.invitations TO core_app;
GRANT SELECT, INSERT, DELETE ON ecosystem.enterprise_employee_assignments, ecosystem.department_employee_assignments TO core_app;

-- +goose Down
DROP TABLE ecosystem.department_employee_assignments, ecosystem.enterprise_employee_assignments;
ALTER TABLE ecosystem.departments DROP CONSTRAINT departments_tenant_id;
DROP TABLE settings.invitations, settings.memberships;
DROP SCHEMA settings;

REVOKE INSERT, UPDATE ON ecosystem.employees FROM core_app;
DROP POLICY tenant_isolation ON ecosystem.employees;
ALTER TABLE ecosystem.employees NO FORCE ROW LEVEL SECURITY;
ALTER TABLE ecosystem.employees DISABLE ROW LEVEL SECURITY;
ALTER TABLE ecosystem.employees
    DROP CONSTRAINT employees_profile_fields,
    DROP CONSTRAINT employees_request_fingerprint,
    DROP CONSTRAINT employees_phone,
    DROP CONSTRAINT employees_request_key,
    DROP CONSTRAINT employees_tenant_id,
    DROP COLUMN created_at,
    DROP COLUMN request_fingerprint,
    DROP COLUMN idempotency_key,
    DROP COLUMN access_state,
    DROP COLUMN email,
    DROP COLUMN phone,
    DROP COLUMN middle_name,
    DROP COLUMN first_name,
    DROP COLUMN last_name,
    DROP COLUMN full_name,
    DROP COLUMN tenant_id;
