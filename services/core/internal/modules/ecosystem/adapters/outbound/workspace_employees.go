package outbound

import (
	"context"
	"errors"
	"strings"

	"github.com/jackc/pgx/v5"
	"neiroot/internal/contracts"
	"neiroot/internal/platform"
	"neiroot/internal/platform/storage"
	"neiroot/services/core/internal/modules/ecosystem/domain"
)

type WorkspaceEmployees struct{ Repository }

const workspaceEmployeeColumns = `id::text,tenant_id::text,full_name,last_name,first_name,middle_name,
coalesce(phone,''),coalesce(email,''),access_state,coalesce(idempotency_key,''),created_at,coalesce(request_fingerprint,'')`

func scanWorkspaceEmployee(row pgx.Row) (domain.Employee, error) {
	var e domain.Employee
	err := row.Scan(&e.ID, &e.TenantID, &e.FullName, &e.LastName, &e.FirstName, &e.MiddleName,
		&e.Phone, &e.Email, &e.AccessState, &e.IdempotencyKey, &e.CreatedAt, &e.RequestFingerprint)
	return e, err
}

func (r WorkspaceEmployees) Create(ctx context.Context, e domain.Employee) error {
	_, err := r.DB.Q(ctx).Exec(ctx, `INSERT INTO ecosystem.employees
		(id,tenant_id,full_name,last_name,first_name,middle_name,phone,email,access_state,idempotency_key,request_fingerprint)
		VALUES($1,$2,$3,$4,$5,$6,nullif($7,''),nullif($8,''),$9,nullif($10,''),nullif($11,''))`,
		e.ID, e.TenantID, e.FullName, e.LastName, e.FirstName, e.MiddleName, e.Phone, e.Email, e.AccessState, e.IdempotencyKey, e.RequestFingerprint)
	if storage.Conflict(err) {
		return platform.Fail(409, "employee_exists", "Сотрудник с таким email или телефоном уже существует.")
	}
	return err
}

func (r WorkspaceEmployees) Get(ctx context.Context, tenant, id string) (domain.Employee, error) {
	e, err := scanWorkspaceEmployee(r.DB.Q(ctx).QueryRow(ctx, "SELECT "+workspaceEmployeeColumns+
		" FROM ecosystem.employees WHERE tenant_id=$1 AND id=$2 AND access_state IS NOT NULL", tenant, id))
	if errors.Is(err, pgx.ErrNoRows) {
		err = platform.Fail(404, "employee_not_found", "Сотрудник не найден.")
	}
	return e, err
}

func (r WorkspaceEmployees) ByKey(ctx context.Context, tenant, key string) (domain.Employee, bool, error) {
	e, err := scanWorkspaceEmployee(r.DB.Q(ctx).QueryRow(ctx, "SELECT "+workspaceEmployeeColumns+
		" FROM ecosystem.employees WHERE tenant_id=$1 AND idempotency_key=$2 AND access_state IS NOT NULL", tenant, key))
	if errors.Is(err, pgx.ErrNoRows) {
		return e, false, nil
	}
	return e, err == nil, err
}

func (r WorkspaceEmployees) List(ctx context.Context, tenant, search string, limit, offset int) ([]domain.Employee, int, error) {
	const filter = ` FROM ecosystem.employees WHERE tenant_id=$1 AND access_state IS NOT NULL
		AND ($2='' OR strpos(lower(full_name),lower($2))>0 OR strpos(lower(email),lower($2))>0 OR strpos(phone,$2)>0)`
	var total int
	if err := r.DB.Q(ctx).QueryRow(ctx, "SELECT count(*)"+filter, tenant, search).Scan(&total); err != nil {
		return nil, 0, err
	}
	rows, err := r.DB.Q(ctx).Query(ctx, "SELECT "+workspaceEmployeeColumns+filter+" ORDER BY created_at DESC,id DESC LIMIT $3 OFFSET $4", tenant, search, limit, offset)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	items := []domain.Employee{}
	for rows.Next() {
		e, err := scanWorkspaceEmployee(rows)
		if err != nil {
			return nil, 0, err
		}
		items = append(items, e)
	}
	return items, total, rows.Err()
}

func (r WorkspaceEmployees) DirectoryCards(ctx context.Context, tenant, employee string) ([]domain.Employee, error) {
	rows, err := r.DB.Q(ctx).Query(ctx, "SELECT "+workspaceEmployeeColumns+`
		FROM ecosystem.employees WHERE tenant_id=$1 AND access_state IS NOT NULL
		AND id=coalesce(nullif($2,'')::uuid,id)`, tenant, employee)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (domain.Employee, error) {
		return scanWorkspaceEmployee(row)
	})
}

func (r WorkspaceEmployees) Link(ctx context.Context, tenant, id, _, state string) error {
	_, err := r.DB.Q(ctx).Exec(ctx, `UPDATE ecosystem.employees SET access_state=$3
		WHERE tenant_id=$1 AND id=$2 AND ($3<>'error' OR access_state<>'active')`, tenant, id, state)
	return err
}

func (r WorkspaceEmployees) DepartmentArchived(ctx context.Context, tenant, department string) (bool, error) {
	var archived bool
	err := r.DB.Q(ctx).QueryRow(ctx, `WITH RECURSIVE lineage AS (
		SELECT id,parent_id,archived FROM ecosystem.departments WHERE tenant_id=$1 AND id=$2
		UNION SELECT p.id,p.parent_id,p.archived FROM ecosystem.departments p JOIN lineage c ON p.id=c.parent_id
		WHERE p.tenant_id=$1
	) SELECT bool_or(archived) FROM lineage HAVING count(*)>0`, tenant, department).Scan(&archived)
	if errors.Is(err, pgx.ErrNoRows) {
		err = platform.Fail(404, "department_not_found", "Отдел не найден.")
	}
	return archived, err
}

func (r WorkspaceEmployees) Assignments(ctx context.Context, tenant, employee, status string) (contracts.EnterpriseEmployeeAssignmentList, error) {
	result := contracts.EnterpriseEmployeeAssignmentList{Items: []contracts.EnterpriseEmployeeAssignment{}}
	rows, err := r.DB.Q(ctx).Query(ctx, `WITH RECURSIVE tree AS (
		SELECT id,name,archived FROM ecosystem.departments WHERE tenant_id=$1 AND parent_id IS NULL
		UNION ALL SELECT d.id,d.name,d.archived OR p.archived FROM ecosystem.departments d
		JOIN tree p ON p.id=d.parent_id WHERE d.tenant_id=$1
	), items AS (
		SELECT t.id,t.name,t.archived FROM ecosystem.department_employee_assignments a
		JOIN tree t ON t.id=a.department_id WHERE a.tenant_id=$1 AND a.employee_id=$2
		UNION ALL SELECT NULL::uuid,''::text,false FROM ecosystem.enterprise_employee_assignments
		WHERE tenant_id=$1 AND employee_id=$2
	)
	SELECT id,name,archived FROM items WHERE $3='all' OR archived=($3='archived') ORDER BY id NULLS FIRST`, tenant, employee, status)
	if err != nil {
		return result, err
	}
	defer rows.Close()
	for rows.Next() {
		var item contracts.EnterpriseEmployeeAssignment
		if err := rows.Scan(&item.DepartmentID, &item.DepartmentName, &item.Archived); err != nil {
			return result, err
		}
		result.Items = append(result.Items, item)
	}
	return result, rows.Err()
}

func (r WorkspaceEmployees) Assign(ctx context.Context, tenant, employee, department string, add bool) error {
	q := r.DB.Q(ctx)
	if add {
		if _, err := q.Exec(ctx, `INSERT INTO ecosystem.enterprise_employee_assignments (tenant_id,employee_id) VALUES($1,$2)
			ON CONFLICT DO NOTHING`, tenant, employee); err != nil {
			return err
		}
		if department == "" {
			return nil
		}
		_, err := q.Exec(ctx, `INSERT INTO ecosystem.department_employee_assignments (tenant_id,employee_id,department_id)
			VALUES($1,$2,$3) ON CONFLICT DO NOTHING`, tenant, employee, department)
		return err
	}
	if department != "" {
		_, err := q.Exec(ctx, `DELETE FROM ecosystem.department_employee_assignments WHERE tenant_id=$1 AND employee_id=$2 AND department_id=$3`, tenant, employee, department)
		return err
	}
	_, err := q.Exec(ctx, `DELETE FROM ecosystem.enterprise_employee_assignments WHERE tenant_id=$1 AND employee_id=$2`, tenant, employee)
	return err
}

func (r WorkspaceEmployees) Departments(ctx context.Context, tenant string) (contracts.CatalogList, error) {
	out := contracts.CatalogList{Items: []contracts.CatalogItem{}}
	rows, err := r.DB.Q(ctx).Query(ctx, `WITH RECURSIVE tree AS (
		SELECT id,name,parent_id,position,archived,archived AS effective_archived,created_at
		FROM ecosystem.departments WHERE tenant_id=$1 AND parent_id IS NULL
		UNION ALL SELECT d.id,d.name,d.parent_id,d.position,d.archived,d.archived OR p.effective_archived,d.created_at
		FROM ecosystem.departments d JOIN tree p ON p.id=d.parent_id WHERE d.tenant_id=$1
	)
	SELECT id,name,parent_id,position,archived,effective_archived,created_at FROM tree ORDER BY position,id`, tenant)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var item contracts.CatalogItem
		if err := rows.Scan(&item.ID, &item.Name, &item.ParentID, &item.Position, &item.Archived, &item.EffectiveArchived, &item.CreatedAt); err != nil {
			return out, err
		}
		out.Items = append(out.Items, item)
	}
	out.Total = len(out.Items)
	out.Limit = out.Total
	return out, rows.Err()
}

func (r WorkspaceEmployees) CheckInvitationProfile(ctx context.Context, tenant, id string, profile domain.Employee) error {
	var duplicate bool
	err := r.DB.Q(ctx).QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM ecosystem.employees
		WHERE tenant_id=$1 AND id<>$2 AND (phone=$3 OR lower(email)=lower($4)))`, tenant, id, profile.Phone, profile.Email).Scan(&duplicate)
	if duplicate {
		return platform.Fail(409, "employee_exists", "Сотрудник с таким email или телефоном уже существует.")
	}
	return err
}

func (r WorkspaceEmployees) ApplyInvitationProfile(ctx context.Context, tenant, id string, profile domain.Employee) error {
	previous, err := r.Get(ctx, tenant, id)
	if err != nil {
		return err
	}
	fingerprint := previous.RequestFingerprint
	if strings.Count(fingerprint, ":") == 1 {
		fingerprint = previous.CreationFingerprint(fingerprint)
	}
	tag, err := r.DB.Q(ctx).Exec(ctx, `UPDATE ecosystem.employees SET last_name=$3,first_name=$4,middle_name=$5,
		full_name=$6,phone=$7,email=$8,request_fingerprint=nullif($9,'') WHERE tenant_id=$1 AND id=$2 AND access_state='pending'`,
		tenant, id, profile.LastName, profile.FirstName, profile.MiddleName, profile.FullName, profile.Phone, profile.Email, fingerprint)
	if storage.Conflict(err) {
		return platform.Fail(409, "employee_exists", "Сотрудник с таким email или телефоном уже существует.")
	}
	if err == nil && tag.RowsAffected() != 1 {
		return platform.Fail(409, "already_active", "Карточка уже связана с другим аккаунтом.")
	}
	return err
}
