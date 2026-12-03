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
