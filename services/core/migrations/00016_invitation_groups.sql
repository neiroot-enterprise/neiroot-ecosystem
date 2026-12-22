-- +goose Up
-- Delivery only. Employment, invitation state and decisions remain in each workspace.
CREATE TABLE ecosystem.invitation_groups (
 id uuid PRIMARY KEY,
 enterprises text[] NOT NULL,
 employees text[] NOT NULL,
 routes jsonb NOT NULL,
 revision uuid NOT NULL,
 token_hash text NOT NULL UNIQUE,
 ciphertext bytea NOT NULL,
 last_command text NOT NULL DEFAULT '',
 CHECK (cardinality(enterprises)=cardinality(employees))
);
CREATE INDEX invitation_group_cards ON ecosystem.invitation_groups USING gin(employees);
ALTER TABLE ecosystem.invitation_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE ecosystem.invitation_groups FORCE ROW LEVEL SECURITY;
CREATE POLICY invitation_group_workspace ON ecosystem.invitation_groups
 USING (current_setting('app.tenant_id',true)=ANY(enterprises));
GRANT SELECT, INSERT, UPDATE ON ecosystem.invitation_groups TO core_app;
-- +goose Down
DROP TABLE ecosystem.invitation_groups;
