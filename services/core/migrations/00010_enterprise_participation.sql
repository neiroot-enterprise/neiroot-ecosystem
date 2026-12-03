-- +goose Up
CREATE TABLE ecosystem.enterprise_participations (
    ecosystem_id uuid NOT NULL REFERENCES ecosystem.personal_ecosystems(id),
    enterprise_id uuid NOT NULL REFERENCES ecosystem.enterprise_registry(id),
    role text NOT NULL CHECK (role IN ('admin', 'user')),
    PRIMARY KEY (ecosystem_id, enterprise_id)
);

ALTER TABLE ecosystem.enterprise_participations ENABLE ROW LEVEL SECURITY;
ALTER TABLE ecosystem.enterprise_participations FORCE ROW LEVEL SECURITY;
CREATE POLICY ecosystem_isolation ON ecosystem.enterprise_participations
    USING (ecosystem_id::text = current_setting('app.tenant_id', true));

GRANT SELECT, INSERT, UPDATE, DELETE ON ecosystem.enterprise_participations TO core_app;

-- +goose Down
DROP TABLE ecosystem.enterprise_participations;
