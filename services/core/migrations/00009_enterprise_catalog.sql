-- +goose Up
ALTER TABLE ecosystem.enterprise_registry
    ADD COLUMN request_name text,
    ADD COLUMN archived boolean NOT NULL DEFAULT false,
    ADD COLUMN created_at timestamptz NOT NULL DEFAULT now(),
    ADD CONSTRAINT enterprise_registry_ecosystem_id_key UNIQUE (ecosystem_id, id);
UPDATE ecosystem.enterprise_registry SET request_name = name;
ALTER TABLE ecosystem.enterprise_registry ALTER COLUMN request_name SET NOT NULL;

CREATE OR REPLACE VIEW ecosystem.owned_enterprises AS
    SELECT ecosystem_id, id AS enterprise_id, name, 'owner'::text AS role
    FROM ecosystem.enterprise_registry WHERE schema_version IS NOT NULL AND NOT archived;

CREATE TABLE ecosystem.personal_organizations (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES ecosystem.personal_ecosystems(id),
    name text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
    inn text NOT NULL CHECK (inn ~ '^([0-9]{10}|[0-9]{12})$'),
    archived boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL,
    UNIQUE (tenant_id, id), UNIQUE (tenant_id, inn)
);
CREATE TABLE ecosystem.enterprise_organizations (
    tenant_id uuid NOT NULL,
    business_id uuid NOT NULL,
    organization_id uuid NOT NULL,
    PRIMARY KEY (tenant_id, business_id, organization_id),
    FOREIGN KEY (tenant_id, business_id) REFERENCES ecosystem.enterprise_registry(ecosystem_id, id),
    FOREIGN KEY (tenant_id, organization_id) REFERENCES ecosystem.personal_organizations(tenant_id, id)
);
CREATE INDEX enterprise_organizations_by_organization ON ecosystem.enterprise_organizations (tenant_id, organization_id);
CREATE TABLE ecosystem.personal_catalog_requests (
    tenant_id uuid NOT NULL,
    kind text NOT NULL,
    request_key text NOT NULL,
    fingerprint text NOT NULL,
    item_id uuid NOT NULL,
    PRIMARY KEY (tenant_id, kind, request_key),
    FOREIGN KEY (tenant_id, item_id) REFERENCES ecosystem.personal_organizations(tenant_id, id)
);
-- +goose StatementBegin
DO $$
DECLARE tab text;
BEGIN
    FOREACH tab IN ARRAY ARRAY['personal_organizations', 'enterprise_organizations', 'personal_catalog_requests'] LOOP
        EXECUTE format('ALTER TABLE ecosystem.%I ENABLE ROW LEVEL SECURITY', tab);
        EXECUTE format('ALTER TABLE ecosystem.%I FORCE ROW LEVEL SECURITY', tab);
        EXECUTE format('CREATE POLICY tenant_isolation ON ecosystem.%I USING (tenant_id::text = current_setting(''app.tenant_id'', true))', tab);
        EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON ecosystem.%I TO core_app', tab);
    END LOOP;
END $$;
-- +goose StatementEnd

-- +goose Down
CREATE OR REPLACE VIEW ecosystem.owned_enterprises AS
    SELECT ecosystem_id, id AS enterprise_id, name, 'owner'::text AS role
    FROM ecosystem.enterprise_registry WHERE schema_version IS NOT NULL;
DROP TABLE ecosystem.personal_catalog_requests, ecosystem.enterprise_organizations, ecosystem.personal_organizations;
ALTER TABLE ecosystem.enterprise_registry
    DROP CONSTRAINT enterprise_registry_ecosystem_id_key,
    DROP COLUMN created_at, DROP COLUMN archived, DROP COLUMN request_name;
