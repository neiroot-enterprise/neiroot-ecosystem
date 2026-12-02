-- +goose Up
CREATE TABLE settings.account_navigation_orders (
    issuer text NOT NULL,
    subject text NOT NULL,
    list_id text NOT NULL,
    items text[] NOT NULL,
    PRIMARY KEY (issuer, subject, list_id),
    CHECK (cardinality(items) BETWEEN 1 AND 100)
);
ALTER TABLE settings.account_navigation_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE settings.account_navigation_orders FORCE ROW LEVEL SECURITY;
CREATE POLICY navigation_account ON settings.account_navigation_orders
    USING (issuer=current_setting('app.issuer',true) AND subject=current_setting('app.subject',true))
    WITH CHECK (issuer=current_setting('app.issuer',true) AND subject=current_setting('app.subject',true));
GRANT SELECT, INSERT, UPDATE ON settings.account_navigation_orders TO core_app;

-- +goose Down
DROP TABLE settings.account_navigation_orders;
