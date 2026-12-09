-- +goose Up
SELECT set_config('app.tenant_id', coalesce((SELECT enterprise_id::text FROM ecosystem.ownership), ''), true);

-- A linked, non-revoked direct hire has a confirmed enterprise connection.
-- Leave ambiguous unlinked cards and completed enterprise-level transfers alone.
INSERT INTO ecosystem.enterprise_employee_assignments (tenant_id, employee_id)
SELECT e.tenant_id, e.id
FROM ecosystem.employees e
JOIN settings.memberships m ON m.tenant_id=e.tenant_id AND m.employee_id=e.id
WHERE e.idempotency_key IS NOT NULL AND e.access_state='active'
    AND m.subject IS NOT NULL AND NOT m.access_revoked AND m.role IN ('admin', 'user')
    AND NOT EXISTS (
        SELECT 1 FROM ecosystem.assignment_operations a
        WHERE a.tenant_id=e.tenant_id AND (
            (a.target_employee_id=e.id AND a.operation_id::text=e.idempotency_key)
            OR (a.target_employee_id IS NULL AND a.state='completed'
                AND a.request->>'SourceEmployee'=e.id::text
                AND a.request->>'SourceDepartment'=''
                AND a.request->>'KeepSource'='false')
        )
    )
ON CONFLICT DO NOTHING;

-- +goose Down
-- Preserve assignments that may have been used since the upgrade.
SELECT 1;
