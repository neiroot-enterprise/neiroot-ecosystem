-- +goose Up
-- Version 15 was applied independently on the invitations and work history branches.
-- Preserve the installed objects and complete the missing half in this transaction.
-- +goose StatementBegin
DO $migration$
BEGIN
  IF to_regclass('ecosystem.invitation_routes') IS NULL THEN
    -- Routing hints only. These rows grant neither participation nor access.
    CREATE TABLE ecosystem.invitation_routes (
        enterprise_id uuid NOT NULL REFERENCES ecosystem.enterprise_registry(id) ON DELETE CASCADE,
        issuer text NOT NULL,
        subject text NOT NULL,
        PRIMARY KEY (enterprise_id,issuer,subject)
    );
    CREATE INDEX invitation_routes_account ON ecosystem.invitation_routes(issuer,subject);
    ALTER TABLE ecosystem.invitation_routes ENABLE ROW LEVEL SECURITY;
    ALTER TABLE ecosystem.invitation_routes FORCE ROW LEVEL SECURITY;
    CREATE POLICY route_workspace ON ecosystem.invitation_routes
        USING (enterprise_id::text=current_setting('app.tenant_id',true));
    CREATE POLICY route_account ON ecosystem.invitation_routes FOR SELECT
        USING (subject=current_setting('app.subject',true));
    GRANT SELECT,INSERT,DELETE ON ecosystem.invitation_routes TO core_app;
  END IF;
  IF to_regclass('ecosystem.notification_reads') IS NULL THEN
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
  END IF;
END
$migration$;
-- +goose StatementEnd

-- +goose Down
DROP TABLE ecosystem.notification_reads, ecosystem.former_notification_sources;
