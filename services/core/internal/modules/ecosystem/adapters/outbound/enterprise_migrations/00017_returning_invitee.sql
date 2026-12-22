-- +goose Up
-- Branch 8.6 used version 15 for manual access. Restore the invitation
-- columns before the returning-recipient backfill reads declined_by.
-- +goose StatementBegin
DO $migration$
BEGIN
  IF NOT EXISTS (SELECT FROM information_schema.columns WHERE table_schema='settings' AND table_name='invitations' AND column_name='declined_by') THEN
    ALTER TABLE settings.invitations ADD COLUMN declined_by text CHECK (declined_by IS NULL OR revoked_at IS NOT NULL);
    CREATE INDEX invitation_registration_subject ON settings.invitation_registrations(subject) WHERE subject IS NOT NULL;
  END IF;
END
$migration$;
-- +goose StatementEnd

ALTER TABLE settings.invitations
    ADD COLUMN returning_subject text CHECK (btrim(returning_subject) <> ''),
    ADD COLUMN personal_reminder boolean NOT NULL DEFAULT false
        CHECK (NOT personal_reminder OR returning_subject IS NOT NULL);

-- Each enterprise database has one owner row. Preserve forced RLS during
-- upgrade. Recover the previous decision only for the same card and period.
SELECT set_config('app.tenant_id', enterprise_id::text, true) FROM ecosystem.ownership;
UPDATE settings.invitations SET returning_subject=declined_by WHERE declined_by IS NOT NULL;
WITH previous AS (
    SELECT id, lag(declined_by) OVER w AS subject, lag(email) OVER w AS previous_email
    FROM settings.invitations
    WINDOW w AS (PARTITION BY tenant_id,employee_id,period_id ORDER BY created_at,id)
)
UPDATE settings.invitations i SET returning_subject=p.subject,personal_reminder=true
FROM previous p WHERE p.id=i.id AND p.subject IS NOT NULL
    AND lower(i.email)=lower(p.previous_email)
    AND i.accepted_by IS NULL AND i.revoked_at IS NULL AND i.expires_at>now()
    AND NOT EXISTS (SELECT FROM settings.invitation_registrations r
                    WHERE r.tenant_id=i.tenant_id AND r.employee_id=i.employee_id);

-- +goose Down
ALTER TABLE settings.invitations DROP COLUMN personal_reminder, DROP COLUMN returning_subject;
