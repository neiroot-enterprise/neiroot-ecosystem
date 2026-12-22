-- +goose Up
-- One immutable notification per invitation. Delivery/read state belongs to
-- the notification consumer, never to the card navigation request.
CREATE TABLE settings.invitation_decline_outbox (
    invitation_id uuid PRIMARY KEY REFERENCES settings.invitations(id),
    tenant_id uuid NOT NULL,
    employee_id uuid NOT NULL,
    occurred_at timestamptz NOT NULL,
    recipient_issuer text NOT NULL,
    recipient_subject text NOT NULL,
    FOREIGN KEY (tenant_id, employee_id) REFERENCES settings.memberships(tenant_id, employee_id)
);
ALTER TABLE settings.invitation_decline_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE settings.invitation_decline_outbox FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON settings.invitation_decline_outbox
    USING (tenant_id::text = current_setting('app.tenant_id', true));
GRANT SELECT, INSERT ON settings.invitation_decline_outbox TO core_app;
-- +goose Down
DROP TABLE settings.invitation_decline_outbox;
