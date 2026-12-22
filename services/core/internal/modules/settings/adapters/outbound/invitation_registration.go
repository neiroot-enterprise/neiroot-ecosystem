package outbound

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
	app "neiroot/services/core/internal/modules/settings/application"
)

func (r WorkspaceRepository) Registration(ctx context.Context, inv app.Invitation) (app.InvitationRegistration, error) {
	var item app.InvitationRegistration
	profile := &item.Profile
	err := r.DB.Q(ctx).QueryRow(ctx, `SELECT operation_id::text,last_name,first_name,middle_name,full_name,phone,email,coalesce(subject,'')
		FROM settings.invitation_registrations WHERE tenant_id=$1 AND employee_id=$2`, inv.TenantID, inv.EmployeeID).
		Scan(&item.OperationID, &profile.LastName, &profile.FirstName, &profile.MiddleName, &profile.FullName, &profile.Phone, &profile.Email, &item.Subject)
	if errors.Is(err, pgx.ErrNoRows) {
		return item, nil
	}
	return item, err
}

func (r WorkspaceRepository) SaveRegistration(ctx context.Context, inv app.Invitation, item app.InvitationRegistration) error {
	p := item.Profile
	_, err := r.DB.Q(ctx).Exec(ctx, `INSERT INTO settings.invitation_registrations
		(tenant_id,employee_id,operation_id,last_name,first_name,middle_name,full_name,phone,email,subject)
		VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,nullif($10,''))
		ON CONFLICT (tenant_id,employee_id) DO UPDATE SET subject=excluded.subject`,
		inv.TenantID, inv.EmployeeID, item.OperationID, p.LastName, p.FirstName, p.MiddleName, p.FullName, p.Phone, p.Email, item.Subject)
	return err
}

func (r WorkspaceRepository) ClearRegistration(ctx context.Context, tenant, employee string) error {
	_, err := r.DB.Q(ctx).Exec(ctx, `DELETE FROM settings.invitation_registrations WHERE tenant_id=$1 AND employee_id=$2`, tenant, employee)
	return err
}

// A new registration and an explicit repeat invitation are separate sources.
// Never restore a discarded registration profile.
const pendingRegistration = ` FROM settings.invitations i
 JOIN settings.memberships m ON m.tenant_id=i.tenant_id AND m.employee_id=i.employee_id
 LEFT JOIN settings.invitation_registrations r ON r.operation_id=i.id AND r.tenant_id=i.tenant_id AND r.employee_id=i.employee_id
 WHERE i.tenant_id=$1 AND (r.subject IS NOT NULL OR i.personal_reminder)
 AND m.subject IS NULL AND NOT m.access_revoked
 AND i.accepted_by IS NULL AND i.revoked_at IS NULL AND i.expires_at>now() `

func (r WorkspaceRepository) ShowReturningInvitation(ctx context.Context, tenant, id string) error {
	_, err := r.DB.Q(ctx).Exec(ctx, `UPDATE settings.invitations SET personal_reminder=true
 WHERE tenant_id=$1 AND id=$2 AND returning_subject IS NOT NULL`, tenant, id)
	return err
}

func (r WorkspaceRepository) InvitationSubjects(ctx context.Context, tenant string) (subjects []string, err error) {
	subjects = []string{}
	err = r.DB.Within(ctx, tenant, func(ctx context.Context) error {
		rows, e := r.DB.Q(ctx).Query(ctx, "SELECT DISTINCT coalesce(i.returning_subject,r.subject)"+pendingRegistration, tenant)
		if e != nil {
			return e
		}
		defer rows.Close()
		for rows.Next() {
			var sub string
			if e = rows.Scan(&sub); e != nil {
				return e
			}
			subjects = append(subjects, sub)
		}
		return rows.Err()
	})
	return
}
func (r WorkspaceRepository) RegisteredInvitations(ctx context.Context, tenant, subject, email string) ([]app.Invitation, error) {
	rows, err := r.DB.Q(ctx).Query(ctx, `SELECT i.id::text,i.employee_id::text,i.token_hash,i.expires_at`+pendingRegistration+
		` AND coalesce(i.returning_subject,r.subject)=$2 AND lower(coalesce(r.email,i.email))=lower($3) ORDER BY i.expires_at,i.id`, tenant, subject, email)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var items []app.Invitation
	for rows.Next() {
		inv := app.Invitation{TenantID: tenant}
		if err = rows.Scan(&inv.ID, &inv.EmployeeID, &inv.Hash, &inv.ExpiresAt); err != nil {
			return nil, err
		}
		items = append(items, inv)
	}
	return items, rows.Err()
}
func (r WorkspaceRepository) Decline(ctx context.Context, id, subject, issuer, owner string) error {
	// The outbox records the exact row and timestamp changed by the decision.
	var saved string
	return r.DB.Q(ctx).QueryRow(ctx, `WITH decision AS (
 UPDATE settings.invitations SET revoked_at=now(),declined_by=$2,token_ciphertext=NULL,
 returning_subject=CASE WHEN returning_subject=$2 OR EXISTS(
 SELECT FROM settings.invitation_registrations r WHERE r.operation_id=invitations.id
 AND r.subject=$2 AND lower(r.email)=lower(invitations.email)) THEN $2 END
 WHERE id=$1 AND accepted_by IS NULL AND revoked_at IS NULL
 RETURNING id,tenant_id,employee_id,revoked_at)
 INSERT INTO settings.invitation_decline_outbox
 (invitation_id,tenant_id,employee_id,occurred_at,recipient_issuer,recipient_subject)
 SELECT id,tenant_id,employee_id,revoked_at,$3,$4 FROM decision
 RETURNING invitation_id::text`, id, subject, issuer, owner).Scan(&saved)
}

func (r WorkspaceRepository) DeclineEvent(ctx context.Context, tenant, id, issuer, owner string) (app.DeclineEvent, error) {
	var event app.DeclineEvent
	err := r.DB.Q(ctx).QueryRow(ctx, `SELECT employee_id::text,occurred_at
 FROM settings.invitation_decline_outbox WHERE tenant_id=$1 AND invitation_id=$2
 AND recipient_issuer=$3 AND recipient_subject=$4`, tenant, id, issuer, owner).Scan(&event.EmployeeID, &event.OccurredAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return app.DeclineEvent{}, nil
	}
	return event, err
}

// RememberRecipient puts a verified invitation in the inbox without accepting it.
func (r WorkspaceRepository) RememberRecipient(ctx context.Context, inv app.Invitation, subject string) error {
	_, err := r.DB.Q(ctx).Exec(ctx, `UPDATE settings.invitations SET returning_subject=$3,personal_reminder=true
 WHERE tenant_id=$1 AND id=$2 AND revoked_at IS NULL AND accepted_by IS NULL
 AND expires_at>now() AND (returning_subject IS NULL OR returning_subject=$3)`, inv.TenantID, inv.ID, subject)
	return err
}
