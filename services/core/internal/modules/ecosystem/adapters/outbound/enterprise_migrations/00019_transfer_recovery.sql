-- +goose Up
ALTER TABLE ecosystem.assignment_operations
    ADD COLUMN manual_only boolean NOT NULL DEFAULT false,
    ADD COLUMN retry_step smallint NOT NULL DEFAULT 0,
    ADD COLUMN retry_at timestamptz NOT NULL DEFAULT (now() + interval '5 seconds');
CREATE INDEX transfer_due ON ecosystem.assignment_operations(tenant_id,retry_at)
    WHERE target_employee_id IS NOT NULL AND state NOT IN ('completed','stopped');

-- A closed period cannot reopen. One durable signal per operation and period.
CREATE TABLE ecosystem.transfer_outbox (
    tenant_id uuid NOT NULL,
    operation_id uuid NOT NULL,
    period_id uuid NOT NULL,
    destination uuid NOT NULL,
    retry_at timestamptz NOT NULL DEFAULT now(),
    retry_step smallint NOT NULL DEFAULT 0,
    PRIMARY KEY (tenant_id,operation_id,period_id),
    FOREIGN KEY (tenant_id,period_id) REFERENCES ecosystem.employment_periods(tenant_id,id)
);
ALTER TABLE ecosystem.transfer_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE ecosystem.transfer_outbox FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON ecosystem.transfer_outbox
    USING (tenant_id::text = current_setting('app.tenant_id', true));
GRANT SELECT, INSERT, UPDATE, DELETE ON ecosystem.transfer_outbox TO core_app;

-- +goose StatementBegin
CREATE FUNCTION ecosystem.wake_transfer() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO ecosystem.transfer_outbox (tenant_id,operation_id,period_id,destination)
    SELECT tenant_id,id,NEW.id,peer_enterprise_id FROM ecosystem.employment_operations
      WHERE tenant_id=NEW.tenant_id AND period_id=NEW.id AND kind='transfer'
        AND state='pending' AND peer_enterprise_id IS NOT NULL
    UNION ALL
    SELECT tenant_id,operation_id,NEW.id,tenant_id FROM ecosystem.assignment_operations
      WHERE tenant_id=NEW.tenant_id AND target_period_id=NEW.id AND state='target_assigned'
    ON CONFLICT DO NOTHING;
    RETURN NEW;
END $$;
-- +goose StatementEnd
CREATE TRIGGER transfer_period_closed AFTER UPDATE OF is_open ON ecosystem.employment_periods
    FOR EACH ROW WHEN (OLD.is_open AND NOT NEW.is_open) EXECUTE FUNCTION ecosystem.wake_transfer();

-- +goose Down
DROP TRIGGER transfer_period_closed ON ecosystem.employment_periods;
DROP FUNCTION ecosystem.wake_transfer();
DROP TABLE ecosystem.transfer_outbox;
DROP INDEX ecosystem.transfer_due;
ALTER TABLE ecosystem.assignment_operations DROP COLUMN manual_only, DROP COLUMN retry_step, DROP COLUMN retry_at;
