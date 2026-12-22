-- +goose Up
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
-- +goose Down
DROP TABLE ecosystem.invitation_routes;
