-- +goose Up
CREATE TABLE ecosystem.departments (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL CHECK (tenant_id = business_id),
    business_id uuid NOT NULL REFERENCES ecosystem.ownership(enterprise_id),
    parent_id uuid REFERENCES ecosystem.departments(id),
    name text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
    position integer NOT NULL,
    archived boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL,
    CHECK (parent_id IS DISTINCT FROM id)
);
CREATE UNIQUE INDEX departments_name ON ecosystem.departments (parent_id, lower(name)) NULLS NOT DISTINCT WHERE NOT archived;
CREATE TABLE ecosystem.catalog_requests (
    tenant_id uuid NOT NULL REFERENCES ecosystem.ownership(enterprise_id),
    kind text NOT NULL,
    request_key text NOT NULL,
    fingerprint text NOT NULL,
    item_id uuid NOT NULL REFERENCES ecosystem.departments(id),
    PRIMARY KEY (tenant_id, kind, request_key)
);
ALTER TABLE ecosystem.departments ENABLE ROW LEVEL SECURITY;
ALTER TABLE ecosystem.departments FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON ecosystem.departments USING (tenant_id::text = current_setting('app.tenant_id', true));
ALTER TABLE ecosystem.catalog_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE ecosystem.catalog_requests FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON ecosystem.catalog_requests USING (tenant_id::text = current_setting('app.tenant_id', true));
GRANT SELECT, INSERT, UPDATE ON ecosystem.departments TO core_app;
GRANT SELECT, INSERT ON ecosystem.catalog_requests TO core_app;

-- +goose Down
DROP TABLE ecosystem.catalog_requests, ecosystem.departments;
