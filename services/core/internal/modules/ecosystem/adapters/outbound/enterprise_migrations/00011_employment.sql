-- +goose Up
-- Additive only. Existing memberships/assignments remain authoritative until
-- the reviewed cutover. In particular, access_revoked is not a dismissal date.
CREATE TABLE ecosystem.positions (
    tenant_id uuid NOT NULL REFERENCES ecosystem.ownership(enterprise_id),
    id uuid NOT NULL,
    name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 200),
    archived boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, id)
);

CREATE TABLE ecosystem.employment_periods (
    tenant_id uuid NOT NULL,
    id uuid NOT NULL,
    employee_id uuid NOT NULL,
    is_open boolean NOT NULL DEFAULT true,
    started_at timestamptz DEFAULT now(),
    ended_at timestamptz,
    PRIMARY KEY (tenant_id, id),
    UNIQUE (tenant_id, id, is_open),
    FOREIGN KEY (tenant_id, employee_id) REFERENCES ecosystem.employees(tenant_id, id),
    CHECK (NOT is_open OR ended_at IS NULL),
    CHECK (ended_at >= started_at)
);
CREATE UNIQUE INDEX one_open_period ON ecosystem.employment_periods(tenant_id, employee_id) WHERE is_open;
CREATE INDEX employee_period_history ON ecosystem.employment_periods(tenant_id, employee_id, started_at);

CREATE TABLE ecosystem.work_assignments (
    tenant_id uuid NOT NULL,
    id uuid NOT NULL,
    period_id uuid NOT NULL,
    department_id uuid,
    position_id uuid,
    state text NOT NULL CHECK (state IN ('active','suspended','ended')),
    started_at timestamptz DEFAULT now(),
    ended_at timestamptz,
    successor_id uuid,
    archive_operation_id uuid,
    -- Ended rows may belong to either open or closed periods.
    needs_open boolean GENERATED ALWAYS AS (CASE WHEN state <> 'ended' THEN true END) STORED,
    PRIMARY KEY (tenant_id, id),
    UNIQUE (tenant_id, period_id, id),
    FOREIGN KEY (tenant_id, period_id) REFERENCES ecosystem.employment_periods(tenant_id, id),
    FOREIGN KEY (tenant_id, period_id, needs_open)
        REFERENCES ecosystem.employment_periods(tenant_id, id, is_open) DEFERRABLE INITIALLY DEFERRED,
    FOREIGN KEY (tenant_id, department_id) REFERENCES ecosystem.departments(tenant_id, id),
    FOREIGN KEY (tenant_id, position_id) REFERENCES ecosystem.positions(tenant_id, id),
    FOREIGN KEY (tenant_id, period_id, successor_id)
        REFERENCES ecosystem.work_assignments(tenant_id, period_id, id) DEFERRABLE INITIALLY DEFERRED,
    CHECK (department_id IS NOT NULL OR position_id IS NOT NULL),
    CHECK (state = 'ended' OR (ended_at IS NULL AND successor_id IS NULL)),
    CHECK (successor_id IS DISTINCT FROM id),
    CHECK (ended_at >= started_at)
);
CREATE UNIQUE INDEX active_work_pair ON ecosystem.work_assignments
    (tenant_id, period_id, department_id, position_id) NULLS NOT DISTINCT WHERE state='active';
CREATE INDEX work_by_department ON ecosystem.work_assignments(tenant_id, department_id, position_id);
CREATE INDEX work_by_position ON ecosystem.work_assignments(tenant_id, position_id);

-- Keep confirmed intervals only. Unknown historical names stay unknown.
CREATE TABLE ecosystem.work_name_history (
    tenant_id uuid NOT NULL,
    id uuid NOT NULL,
    department_id uuid,
    position_id uuid,
    name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 200),
    started_at timestamptz NOT NULL DEFAULT now(),
    ended_at timestamptz,
    PRIMARY KEY (tenant_id, id),
    FOREIGN KEY (tenant_id, department_id) REFERENCES ecosystem.departments(tenant_id, id),
    FOREIGN KEY (tenant_id, position_id) REFERENCES ecosystem.positions(tenant_id, id),
    CHECK (num_nonnulls(department_id, position_id)=1),
    CHECK (ended_at >= started_at)
);
CREATE UNIQUE INDEX current_work_name ON ecosystem.work_name_history(tenant_id,department_id,position_id)
    NULLS NOT DISTINCT WHERE ended_at IS NULL;
CREATE INDEX work_names_by_interval ON ecosystem.work_name_history(tenant_id,department_id,position_id,started_at);

-- A local record for each side. Remote IDs are opaque and never foreign keys.
CREATE TABLE ecosystem.employment_operations (
    tenant_id uuid NOT NULL REFERENCES ecosystem.ownership(enterprise_id),
    id uuid NOT NULL,
    kind text NOT NULL,
    period_id uuid,
    peer_enterprise_id uuid,
    peer_period_id uuid,
    initiator text NOT NULL,
    completed_by text,
    state text NOT NULL CHECK (state IN ('pending','target_assigned','awaiting_reconciliation',
        'awaiting_decision','completed','stopped','cancelled')),
    version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
    parameters jsonb NOT NULL DEFAULT '{}',
    result jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id,id),
    FOREIGN KEY (tenant_id,period_id) REFERENCES ecosystem.employment_periods(tenant_id,id),
    CHECK (peer_enterprise_id IS DISTINCT FROM tenant_id)
);
CREATE INDEX employment_pending ON ecosystem.employment_operations(tenant_id,state,period_id);
CREATE TABLE ecosystem.employment_commands (
    tenant_id uuid NOT NULL,
    actor text NOT NULL,
    request_key text NOT NULL,
    fingerprint text NOT NULL,
    operation_id uuid NOT NULL,
    result jsonb,
    PRIMARY KEY (tenant_id,actor,request_key),
    FOREIGN KEY (tenant_id,operation_id) REFERENCES ecosystem.employment_operations(tenant_id,id)
);
CREATE TABLE ecosystem.transfer_attempts (
    tenant_id uuid NOT NULL,
    operation_id uuid NOT NULL,
    attempt bigint NOT NULL CHECK (attempt > 0),
    period_id uuid NOT NULL,
    actor text NOT NULL,
    state text NOT NULL CHECK (state IN ('reserved','committed','blocked')),
    PRIMARY KEY (tenant_id,operation_id,attempt),
    FOREIGN KEY (tenant_id,operation_id) REFERENCES ecosystem.employment_operations(tenant_id,id),
    FOREIGN KEY (tenant_id,period_id) REFERENCES ecosystem.employment_periods(tenant_id,id)
);
CREATE UNIQUE INDEX one_reserved_transfer ON ecosystem.transfer_attempts(tenant_id,period_id) WHERE state='reserved';

-- Settings owns access. Period, object and operation IDs are checked via ports.
CREATE TABLE settings.period_roles (
    tenant_id uuid NOT NULL,
    period_id uuid NOT NULL,
    employee_id uuid NOT NULL,
    role text NOT NULL CHECK (role IN ('user','admin')),
    PRIMARY KEY (tenant_id,period_id),
    UNIQUE (tenant_id,period_id,employee_id),
    FOREIGN KEY (tenant_id,employee_id) REFERENCES settings.memberships(tenant_id,employee_id)
);
ALTER TABLE settings.invitations ADD COLUMN period_id uuid,
    ADD FOREIGN KEY (tenant_id,period_id,employee_id)
        REFERENCES settings.period_roles(tenant_id,period_id,employee_id);
CREATE TABLE settings.work_restrictions (
    tenant_id uuid NOT NULL,
    operation_id uuid NOT NULL,
    period_id uuid NOT NULL,
    suspended_at timestamptz NOT NULL DEFAULT now(),
    released_at timestamptz,
    PRIMARY KEY (tenant_id,operation_id),
    FOREIGN KEY (tenant_id,period_id) REFERENCES settings.period_roles(tenant_id,period_id),
    CHECK (released_at >= suspended_at)
);
CREATE INDEX open_work_restrictions ON settings.work_restrictions(tenant_id,period_id) WHERE released_at IS NULL;
CREATE TABLE settings.work_permissions (
    tenant_id uuid NOT NULL REFERENCES ecosystem.ownership(enterprise_id),
    object_kind text NOT NULL CHECK (object_kind IN ('department','position')),
    object_id uuid NOT NULL,
    version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
    hire boolean NOT NULL DEFAULT false,
    assign_enterprise boolean NOT NULL DEFAULT false,
    assign_branch boolean NOT NULL DEFAULT false,
    dismiss boolean NOT NULL DEFAULT false,
    edit_departments boolean NOT NULL DEFAULT false,
    move_departments boolean NOT NULL DEFAULT false,
    PRIMARY KEY (tenant_id,object_kind,object_id)
);

-- +goose StatementBegin
DO $migration$
DECLARE rel regclass;
BEGIN
    FOREACH rel IN ARRAY ARRAY[
        'ecosystem.positions','ecosystem.employment_periods','ecosystem.work_assignments',
        'ecosystem.work_name_history','ecosystem.employment_operations','ecosystem.employment_commands',
        'ecosystem.transfer_attempts','settings.period_roles','settings.work_restrictions','settings.work_permissions'
    ]::regclass[] LOOP
        EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY',rel);
        EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY',rel);
        EXECUTE format('CREATE POLICY tenant_isolation ON %s USING (tenant_id::text = current_setting(''app.tenant_id'',true))',rel);
        EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %s TO core_app',rel);
    END LOOP;
END
$migration$;
-- +goose StatementEnd

-- +goose Down
-- Only an unused expansion is reversible. Hold locks and inspect every row,
-- including for migration owners subject to FORCE RLS. Goose rolls back on error.
-- +goose StatementBegin
DO $migration$
DECLARE rel regclass; occupied boolean;
BEGIN
    FOREACH rel IN ARRAY ARRAY[
        'ecosystem.positions','ecosystem.employment_periods','ecosystem.work_assignments',
        'ecosystem.work_name_history','ecosystem.employment_operations','ecosystem.employment_commands',
        'ecosystem.transfer_attempts','settings.period_roles','settings.work_restrictions','settings.work_permissions'
    ]::regclass[] LOOP
        EXECUTE format('ALTER TABLE %s NO FORCE ROW LEVEL SECURITY',rel);
        EXECUTE format('SELECT EXISTS (SELECT FROM %s)',rel) INTO occupied;
        IF occupied THEN
            RAISE EXCEPTION 'Cannot remove populated employment table %',rel;
        END IF;
    END LOOP;
END
$migration$;
-- +goose StatementEnd
ALTER TABLE settings.invitations DROP COLUMN period_id;
DROP TABLE settings.work_restrictions, settings.period_roles, settings.work_permissions,
    ecosystem.transfer_attempts, ecosystem.employment_commands, ecosystem.employment_operations,
    ecosystem.work_assignments, ecosystem.work_name_history, ecosystem.employment_periods, ecosystem.positions;
