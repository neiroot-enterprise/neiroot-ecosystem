package outbound

import "context"

func (r WorkspaceRepository) EnterpriseRoleFacts(ctx context.Context, t string, periods []string) (string, error) {
	var facts string
	err := r.DB.Q(ctx).QueryRow(ctx, `SELECT jsonb_build_array(
 (SELECT jsonb_agg(jsonb_build_array(employee_id,role,access_revoked) ORDER BY employee_id) FROM settings.memberships WHERE tenant_id=$1),
 (SELECT jsonb_agg(to_jsonb(p) ORDER BY period_id) FROM settings.period_roles p WHERE tenant_id=$1 AND period_id=ANY($2::uuid[])))::text`, t, periods).Scan(&facts)
	return facts, err
}

func (r WorkspaceRepository) ResetEnterpriseRoles(ctx context.Context, t string, periods []string) error {
	q := r.DB.Q(ctx)
	if _, err := q.Exec(ctx, `UPDATE settings.period_roles SET role='user' WHERE tenant_id=$1 AND period_id=ANY($2::uuid[]) AND role='admin'`, t, periods); err != nil {
		return err
	}
	_, err := q.Exec(ctx, `WITH changed AS (UPDATE settings.memberships SET role='user' WHERE tenant_id=$1 AND NOT access_revoked AND role='admin' RETURNING *)
 INSERT INTO settings.participation_outbox(tenant_id,employee_id,issuer,subject,role,access_revoked)
 SELECT tenant_id,employee_id,issuer,subject,role,access_revoked FROM changed WHERE subject IS NOT NULL
 ON CONFLICT(tenant_id,employee_id) DO UPDATE SET issuer=excluded.issuer,subject=excluded.subject,role=excluded.role,access_revoked=excluded.access_revoked`, t)
	return err
}
