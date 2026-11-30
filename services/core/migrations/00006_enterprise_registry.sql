-- +goose Up
CREATE TABLE company.personal_ecosystems (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    issuer text NOT NULL,
    subject text NOT NULL,
    name text CHECK (btrim(name) <> ''),
    UNIQUE (issuer, subject)
);
CREATE TABLE company.enterprise_registry (
    id uuid PRIMARY KEY,
    ecosystem_id uuid NOT NULL REFERENCES company.personal_ecosystems,
    request_key text NOT NULL,
    name text NOT NULL,
    node_id text NOT NULL,
    database_name name NOT NULL,
    schema_version bigint CHECK (schema_version > 0),
    UNIQUE (ecosystem_id, request_key),
    UNIQUE (node_id, database_name)
);
-- A non-null schema version publishes the completed reservation.
CREATE VIEW company.owned_enterprises AS
    SELECT ecosystem_id, id AS enterprise_id, name, 'owner'::text AS role
    FROM company.enterprise_registry WHERE schema_version IS NOT NULL;
GRANT SELECT, INSERT, UPDATE ON company.personal_ecosystems TO core_app;
GRANT SELECT, INSERT, UPDATE ON company.enterprise_registry TO core_app;
GRANT SELECT ON company.owned_enterprises TO core_app;

-- +goose Down
DROP VIEW company.owned_enterprises;
DROP TABLE company.enterprise_registry;
DROP TABLE company.personal_ecosystems;
