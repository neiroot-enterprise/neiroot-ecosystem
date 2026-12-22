package outbound

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
	"neiroot/internal/platform"
	"neiroot/internal/platform/storage"
	app "neiroot/services/core/internal/modules/settings/application"
	"neiroot/services/core/internal/modules/settings/domain"
)

type WorkspaceRepository struct {
	Repository
	Issuer, Name string
	OpenPeriod   func(context.Context, string, string) (string, error)
	IsOwner      func(context.Context, string, string, string) (bool, error)
}

func (r WorkspaceRepository) TenantName(context.Context, string) (string, error) { return r.Name, nil }

func (r WorkspaceRepository) Membership(ctx context.Context, tenant, subject string) (domain.Role, string, error) {
	var role domain.Role
	var employee string
	owner, err := r.IsOwner(ctx, tenant, r.Issuer, subject)
	if err != nil {
		return "", "", err
	}
	err = r.DB.Q(ctx).QueryRow(ctx, `SELECT role,employee_id::text FROM settings.memberships
		WHERE tenant_id=$1 AND issuer=$2 AND subject=$3 AND NOT access_revoked`, tenant, r.Issuer, subject).Scan(&role, &employee)
	if owner && (err == nil || errors.Is(err, pgx.ErrNoRows)) {
		return domain.Owner, employee, nil
	}
	if errors.Is(err, pgx.ErrNoRows) {
		err = platform.Fail(403, "enterprise_forbidden", "Нет доступа к предприятию.")
	}
	if err != nil {
		return "", "", err
	}
	var restricted bool
	err = r.DB.Q(ctx).QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM settings.work_restrictions w JOIN settings.period_roles p USING(tenant_id,period_id) WHERE w.tenant_id=$1 AND p.employee_id=$2 AND w.released_at IS NULL)`, tenant, employee).Scan(&restricted)
	if err != nil {
		return "", "", err
	}
	if restricted {
		period, err := r.OpenPeriod(ctx, tenant, employee)
		if err != nil {
			return "", "", err
		}
		if period != "" {
			err = r.DB.Q(ctx).QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM settings.work_restrictions WHERE tenant_id=$1 AND period_id=$2 AND released_at IS NULL)`, tenant, period).Scan(&restricted)
			if err != nil {
				return "", "", err
			}
			if restricted {
				return "", "", platform.Fail(403, "work_access_suspended", "Рабочий доступ приостановлен. За разъяснениями обратитесь к представителю предприятия «"+r.Name+"».")
			}
		}
	}
	return role, employee, nil
}

// EmployeeForIdentity resolves historical assignments independently of current access.
func (r WorkspaceRepository) EmployeeForIdentity(ctx context.Context, tenant, issuer, subject string) (string, error) {
	var employee string
	err := r.DB.Q(ctx).QueryRow(ctx, `SELECT employee_id::text FROM settings.memberships
		WHERE tenant_id=$1 AND issuer=$2 AND subject=$3`, tenant, issuer, subject).Scan(&employee)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", nil
	}
	return employee, err
}

func (r WorkspaceRepository) Role(ctx context.Context, tenant, subject string) (domain.Role, error) {
	role, _, err := r.Membership(ctx, tenant, subject)
	return role, err
}

func (r WorkspaceRepository) EnsureGrant(ctx context.Context, tenant, employee, _ string, role domain.Role, subject string) error {
	_, err := r.DB.Q(ctx).Exec(ctx, `INSERT INTO settings.memberships(tenant_id,employee_id,role,issuer,subject)
		VALUES($1,$2,$3,CASE WHEN $4='' THEN NULL ELSE $5 END,nullif($4,''))`, tenant, employee, role, subject, r.Issuer)
	return err
}

func (r WorkspaceRepository) Grants(ctx context.Context, tenant string, ids []string) (map[string]domain.Grant, error) {
	result := map[string]domain.Grant{}
	if len(ids) == 0 {
		return result, nil
	}
	rows, err := r.DB.Q(ctx).Query(ctx, `SELECT m.employee_id::text,coalesce(m.subject,''),m.role,m.access_revoked,
		coalesce((SELECT CASE WHEN i.accepted_by IS NOT NULL THEN 'accepted'
			WHEN i.declined_by IS NOT NULL THEN 'declined' WHEN i.revoked_at IS NOT NULL THEN 'revoked' WHEN i.expires_at<=now() THEN 'expired' ELSE 'pending' END
		FROM settings.invitations i WHERE i.tenant_id=m.tenant_id AND i.employee_id=m.employee_id
		ORDER BY i.created_at DESC,i.id DESC LIMIT 1),'') FROM settings.memberships m
		WHERE m.tenant_id=$1 AND m.employee_id=ANY($2::uuid[])`, tenant, ids)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var g domain.Grant
		if err := rows.Scan(&g.EmployeeID, &g.Subject, &g.Role, &g.AccessRevoked, &g.InvitationState); err != nil {
			return nil, err
		}
		result[g.EmployeeID] = g
	}
	return result, rows.Err()
}

func (r WorkspaceRepository) Activate(ctx context.Context, tenant, employee, subject string) error {
	tag, err := r.DB.Q(ctx).Exec(ctx, `UPDATE settings.memberships SET issuer=$4,subject=$3
		WHERE tenant_id=$1 AND employee_id=$2 AND (subject IS NULL OR (subject=$3 AND issuer=$4))`, tenant, employee, subject, r.Issuer)
	if storage.Conflict(err) {
		return platform.Fail(409, "account_already_linked", "Аккаунт уже подключён к предприятию.")
	}
	if err != nil {
		return err
	}
	if tag.RowsAffected() != 1 {
		return platform.Fail(409, "already_active", "Карточка уже связана с другим аккаунтом.")
	}
	return r.enqueueParticipation(ctx, tenant, employee)
}

func (r WorkspaceRepository) ChangeRole(ctx context.Context, tenant, employee string, role domain.Role, period string) error {
	if err := r.Repository.ChangeRole(ctx, tenant, employee, role, period); err != nil {
		return err
	}
	if period != "" {
		_, err := r.DB.Q(ctx).Exec(ctx, `INSERT INTO settings.period_roles(tenant_id,period_id,employee_id,role) VALUES($1,$2,$3,$4) ON CONFLICT(tenant_id,period_id) DO UPDATE SET role=excluded.role`, tenant, period, employee, role)
		if err != nil {
			return err
		}
	}
	return r.enqueueParticipation(ctx, tenant, employee)
}

func (r WorkspaceRepository) Accept(ctx context.Context, id, subject string) error {
	_, err := r.DB.Q(ctx).Exec(ctx, `UPDATE settings.invitations SET accepted_by=$2,accepted_issuer=$3,token_ciphertext=NULL WHERE id=$1`, id, subject, r.Issuer)
	return err
}

func (r WorkspaceRepository) Lookup(ctx context.Context, hash string, lock bool) (app.Invitation, error) {
	var i app.Invitation
	query := `SELECT id::text,tenant_id::text,employee_id::text,email,token_hash,expires_at,
		CASE WHEN accepted_by IS NULL THEN '' WHEN accepted_issuer=$2 THEN accepted_by ELSE 'another issuer' END,
		revoked_at IS NOT NULL, coalesce(returning_subject,'') FROM settings.invitations WHERE token_hash=$1`
	if lock {
		query += " FOR UPDATE"
	}
	err := r.DB.Q(ctx).QueryRow(ctx, query, hash, r.Issuer).Scan(&i.ID, &i.TenantID, &i.EmployeeID, &i.Email, &i.Hash, &i.ExpiresAt, &i.AcceptedBy, &i.Revoked, &i.ReturningSubject)
	if errors.Is(err, pgx.ErrNoRows) {
		err = platform.Fail(404, "invitation_not_found", "Приглашение не найдено.")
	}
	return i, err
}

func (r WorkspaceRepository) enqueueParticipation(ctx context.Context, tenant, employee string) error {
	_, err := r.DB.Q(ctx).Exec(ctx, `INSERT INTO settings.participation_outbox (tenant_id,employee_id,issuer,subject,role,access_revoked)
		SELECT tenant_id,employee_id,issuer,subject,role,access_revoked FROM settings.memberships WHERE tenant_id=$1 AND employee_id=$2
		AND subject IS NOT NULL AND role IN ('user','admin')
		ON CONFLICT (tenant_id,employee_id) DO UPDATE SET issuer=excluded.issuer,subject=excluded.subject,role=excluded.role,access_revoked=excluded.access_revoked`, tenant, employee)
	return err
}

func (r WorkspaceRepository) PublishPending(ctx context.Context, tenant string,
	publish func(context.Context, string, string, string, string, bool) error) error {
	for {
		published := false
		err := r.DB.Within(ctx, tenant, func(ctx context.Context) error {
			var employee, issuer, subject, role string
			var revoked bool
			err := r.DB.Q(ctx).QueryRow(ctx, `SELECT employee_id::text,issuer,subject,role,access_revoked
				FROM settings.participation_outbox WHERE tenant_id=$1 ORDER BY employee_id LIMIT 1
				FOR UPDATE`, tenant).Scan(&employee, &issuer, &subject, &role, &revoked)
			if errors.Is(err, pgx.ErrNoRows) {
				return nil
			}
			if err != nil {
				return err
			}
			if err := publish(ctx, tenant, issuer, subject, role, revoked); err != nil {
				return err
			}
			_, err = r.DB.Q(ctx).Exec(ctx, `DELETE FROM settings.participation_outbox WHERE tenant_id=$1 AND employee_id=$2`, tenant, employee)
			published = err == nil
			return err
		})
		if err != nil || !published {
			return err
		}
	}
}

func (r WorkspaceRepository) RevokeAssignmentAccess(ctx context.Context, tenant, employee string) error {
	tag, err := r.DB.Q(ctx).Exec(ctx, `UPDATE settings.memberships SET access_revoked=true
		WHERE tenant_id=$1 AND employee_id=$2 AND role IN ('user','admin')
		AND subject IS NOT NULL AND NOT access_revoked`, tenant, employee)
	if err != nil || tag.RowsAffected() == 0 {
		return err
	}
	return r.enqueueParticipation(ctx, tenant, employee)
}

func (r WorkspaceRepository) Issue(ctx context.Context, invitation app.Invitation) error {
	if err := r.Repository.Issue(ctx, invitation); err != nil {
		return err
	}
	period, err := r.OpenPeriod(ctx, invitation.TenantID, invitation.EmployeeID)
	if err != nil {
		return err
	}
	if period != "" {
		if err = r.BindInvitationPeriod(ctx, invitation.TenantID, invitation.ID, period); err != nil {
			return err
		}
	}
	// A replacement preserves the in-progress registration in the same employment.
	if _, err := r.DB.Q(ctx).Exec(ctx, `UPDATE settings.invitation_registrations r SET operation_id=$3
 FROM settings.invitations prior WHERE r.tenant_id=$1 AND r.employee_id=$2 AND prior.id=r.operation_id
 AND prior.period_id IS NOT DISTINCT FROM (SELECT period_id FROM settings.invitations WHERE id=$3)
 AND lower(prior.email)=lower($4)`, invitation.TenantID, invitation.EmployeeID, invitation.ID, invitation.Email); err != nil {
		return err
	}
	// Preserve the returning account only for the same address and employment.
	_, err = r.DB.Q(ctx).Exec(ctx, `WITH previous AS (
 SELECT returning_subject,email,period_id FROM settings.invitations
 WHERE tenant_id=$1 AND employee_id=$2 AND id<>$3
 ORDER BY created_at DESC,id DESC LIMIT 1)
 UPDATE settings.invitations i SET returning_subject=p.returning_subject
 FROM previous p WHERE i.id=$3 AND i.tenant_id=$1 AND p.returning_subject IS NOT NULL
 AND lower(i.email)=lower(p.email) AND i.period_id IS NOT DISTINCT FROM p.period_id
 AND NOT EXISTS(SELECT FROM settings.invitation_registrations r
 WHERE r.tenant_id=$1 AND r.employee_id=$2)`, invitation.TenantID, invitation.EmployeeID, invitation.ID)
	return err
}

func (r WorkspaceRepository) BindInvitationPeriod(ctx context.Context, tenant, invitation, period string) error {
	_, err := r.DB.Q(ctx).Exec(ctx, "UPDATE settings.invitations SET period_id=$3 WHERE tenant_id=$1 AND id=$2", tenant, invitation, period)
	return err
}

func (r WorkspaceRepository) RestoreUserMembership(ctx context.Context, tenant, employee string, connected bool) error {
	_, err := r.DB.Q(ctx).Exec(ctx, "UPDATE settings.memberships SET role='user',access_revoked=false WHERE tenant_id=$1 AND employee_id=$2", tenant, employee)
	if err == nil && connected {
		return r.enqueueParticipation(ctx, tenant, employee)
	}
	return err
}

// Restrictions returns state by period. Counting both edges detects a stale
// command even after a suspend/resume cycle. A new period starts at version 1.
func (r WorkspaceRepository) Restrictions(ctx context.Context, tenant, employee string) (map[string]domain.Restrictions, error) {
	rows, err := r.DB.Q(ctx).Query(ctx, `SELECT p.period_id::text,
 bool_or(w.suspended_by IS NOT NULL AND w.released_at IS NULL),
 bool_or(w.suspended_by IS NULL AND w.released_at IS NULL),
 1+count(*)+count(w.released_at)
 FROM settings.period_roles p JOIN settings.work_restrictions w USING(tenant_id,period_id)
 WHERE p.tenant_id=$1 AND ($2='' OR p.employee_id::text=$2)
 GROUP BY p.period_id`, tenant, employee)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := map[string]domain.Restrictions{}
	for rows.Next() {
		var period string
		var state domain.Restrictions
		if err := rows.Scan(&period, &state.Manual, &state.Automatic, &state.Version); err != nil {
			return nil, err
		}
		result[period] = state
	}
	return result, rows.Err()
}

func (r WorkspaceRepository) SetManualPause(ctx context.Context, tenant, period, actor string, pause bool) error {
	q := r.DB.Q(ctx)
	if pause {
		_, err := q.Exec(ctx, `INSERT INTO settings.work_restrictions(tenant_id,period_id,operation_id,suspended_by)
 VALUES($1,$2,gen_random_uuid(),$3)`, tenant, period, actor)
		return err
	}
	_, err := q.Exec(ctx, `UPDATE settings.work_restrictions SET released_at=clock_timestamp(),released_by=$3
 WHERE tenant_id=$1 AND period_id=$2 AND suspended_by IS NOT NULL AND released_at IS NULL`, tenant, period, actor)
	return err
}
