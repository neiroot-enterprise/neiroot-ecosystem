-- +goose Up
-- These references are candidates for personal history, never grants of access.
CREATE TABLE ecosystem.former_notification_sources (
    ecosystem_id uuid NOT NULL REFERENCES ecosystem.personal_ecosystems(id),
    enterprise_id uuid NOT NULL REFERENCES ecosystem.enterprise_registry(id),
    PRIMARY KEY (ecosystem_id, enterprise_id)
);
CREATE TABLE ecosystem.notification_reads (
    ecosystem_id uuid NOT NULL REFERENCES ecosystem.personal_ecosystems(id),
    event_id text NOT NULL,
    read_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (ecosystem_id, event_id)
);
ALTER TABLE ecosystem.former_notification_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE ecosystem.former_notification_sources FORCE ROW LEVEL SECURITY;
CREATE POLICY personal_sources ON ecosystem.former_notification_sources
    USING (ecosystem_id::text = current_setting('app.tenant_id', true));
ALTER TABLE ecosystem.notification_reads ENABLE ROW LEVEL SECURITY;
ALTER TABLE ecosystem.notification_reads FORCE ROW LEVEL SECURITY;
CREATE POLICY personal_reads ON ecosystem.notification_reads
    USING (ecosystem_id::text = current_setting('app.tenant_id', true));
GRANT SELECT, INSERT ON ecosystem.former_notification_sources, ecosystem.notification_reads TO core_app;

-- +goose Down
DROP TABLE ecosystem.notification_reads, ecosystem.former_notification_sources;
