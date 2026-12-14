-- +goose Up
ALTER TABLE ecosystem.assignment_operations
    ADD COLUMN target_period_id uuid,
    ADD COLUMN target_period_closed boolean NOT NULL DEFAULT false,
    ADD FOREIGN KEY (tenant_id,target_period_id) REFERENCES ecosystem.employment_periods(tenant_id,id);

-- +goose Down
ALTER TABLE ecosystem.assignment_operations DROP COLUMN target_period_closed, DROP COLUMN target_period_id;
