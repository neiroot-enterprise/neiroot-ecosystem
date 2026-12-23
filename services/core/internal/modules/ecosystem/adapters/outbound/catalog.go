package outbound

import (
	"context"
	"encoding/json"
	"neiroot/internal/platform"
	"neiroot/internal/platform/storage"
	"neiroot/services/core/internal/modules/ecosystem/domain"
)

// Catalog writes take a tenant advisory lock before reading the graph. Shared read
// locks provide a consistent multi-query snapshot; business rows are also locked
// for writes. All queries still pass through the tenant-scoped RLS transaction.
func (r *Repository) CatalogLock(ctx context.Context, t, b string, write bool) error {
	fn := "pg_advisory_xact_lock_shared"
	if write {
		fn = "pg_advisory_xact_lock"
	}
	if _, err := r.DB.Q(ctx).Exec(ctx, "SELECT "+fn+"(hashtextextended($1,73))", t); err != nil {
		return err
	}
	if write && b != "" && !r.personalCatalog && r.workspaceBusiness == nil {
		_, err := r.DB.Q(ctx).Exec(ctx, "SELECT id FROM ecosystem.businesses WHERE tenant_id=$1 AND id=$2 FOR UPDATE", t, b)
		return err
	}
	return nil
}
func (r *Repository) CatalogLoad(ctx context.Context, t string) (domain.Catalog, error) {
	c := domain.Catalog{Businesses: map[string]domain.CatalogItem{}, Departments: map[string]domain.CatalogItem{}, Organizations: map[string]domain.CatalogItem{}, Assignments: []domain.Assignment{}, OrganizationLinks: []domain.OrganizationLink{}}
	if r.workspaceBusiness != nil {
		c.Businesses[r.workspaceBusiness.ID] = *r.workspaceBusiness
		return c, r.loadCatalogItems(ctx, t, "departments", c.Departments)
	}
	if r.personalCatalog {
		if err := r.loadCatalogItems(ctx, t, "businesses", c.Businesses); err != nil {
			return c, err
		}
		if err := r.loadCatalogItems(ctx, t, "organizations", c.Organizations); err != nil {
			return c, err
		}
		err := r.loadOrganizationLinks(ctx, t, &c)
		return c, err
	}
	for kind, dest := range map[string]map[string]domain.CatalogItem{"businesses": c.Businesses, "departments": c.Departments, "organizations": c.Organizations} {
		if err := r.loadCatalogItems(ctx, t, kind, dest); err != nil {
			return c, err
		}
	}
	var raw []byte
	err := r.DB.Q(ctx).QueryRow(ctx, `SELECT coalesce(jsonb_agg(jsonb_build_object('businessId',a.business_id,'departmentId',a.department_id,'employeeId',a.employee_id,'employeeName',e.full_name)), '[]'::jsonb)
 FROM (SELECT tenant_id,business_id,NULL::uuid department_id,employee_id FROM ecosystem.business_employees WHERE tenant_id=$1
 UNION ALL SELECT tenant_id,business_id,department_id,employee_id FROM ecosystem.department_employees WHERE tenant_id=$1) a
 JOIN ecosystem.employees e ON e.tenant_id=a.tenant_id AND e.id=a.employee_id`, t).Scan(&raw)
	if err != nil {
		return c, err
	}
	if err = json.Unmarshal(raw, &c.Assignments); err != nil {
		return c, err
	}
	err = r.loadOrganizationLinks(ctx, t, &c)
	return c, err
}

func (r *Repository) loadCatalogItems(ctx context.Context, tenant, kind string, dest map[string]domain.CatalogItem) error {
	columns := "'id',id,'name',name,'archived',archived,'createdAt',created_at"
	if kind == "departments" {
		columns += ",'businessId',business_id,'parentId',parent_id,'position',position"
	}
	if kind == "organizations" {
		columns += ",'inn',inn"
	}
	table, scope := kind, "tenant_id=$1"
	if r.personalCatalog && kind == "businesses" {
		table, scope = "enterprise_registry", "ecosystem_id=$1 AND schema_version IS NOT NULL"
	}
	if r.personalCatalog && kind == "organizations" {
		table = "personal_organizations"
	}
	var raw []byte
	if err := r.DB.Q(ctx).QueryRow(ctx, "SELECT coalesce(jsonb_object_agg(id,jsonb_build_object("+columns+")), '{}'::jsonb) FROM ecosystem."+table+" WHERE "+scope, tenant).Scan(&raw); err != nil {
		return err
	}
	return json.Unmarshal(raw, &dest)
}

func (r *Repository) organizationLinksTable() string {
	if r.personalCatalog {
		return "ecosystem.enterprise_organizations"
	}
	return "ecosystem.business_organizations"
}

func (r *Repository) loadOrganizationLinks(ctx context.Context, tenant string, c *domain.Catalog) error {
	var raw []byte
	err := r.DB.Q(ctx).QueryRow(ctx, `SELECT coalesce(jsonb_agg(jsonb_build_object('businessId',business_id,'organizationId',organization_id)), '[]'::jsonb) FROM `+r.organizationLinksTable()+` WHERE tenant_id=$1`, tenant).Scan(&raw)
	if err != nil {
		return err
	}
	return json.Unmarshal(raw, &c.OrganizationLinks)
}

func (r *Repository) CatalogPut(ctx context.Context, t, kind string, e domain.CatalogItem) error {
	var err error
	switch kind {
	case "businesses":
		if r.personalCatalog {
			_, err = r.DB.Q(ctx).Exec(ctx, `UPDATE ecosystem.enterprise_registry SET name=$3,archived=$4 WHERE id=$1 AND ecosystem_id=$2 AND schema_version IS NOT NULL`, e.ID, t, e.Name, e.Archived)
			break
		}
		_, err = r.DB.Q(ctx).Exec(ctx, `INSERT INTO ecosystem.businesses(id,tenant_id,name,archived,created_at) VALUES($1,$2,$3,$4,$5) ON CONFLICT(id) DO UPDATE SET name=excluded.name,archived=excluded.archived WHERE ecosystem.businesses.tenant_id=$2`, e.ID, t, e.Name, e.Archived, e.CreatedAt)
	case "organizations":
		table := "ecosystem.organizations"
		if r.personalCatalog {
			table = "ecosystem.personal_organizations"
		}
		_, err = r.DB.Q(ctx).Exec(ctx, `INSERT INTO `+table+` AS organization(id,tenant_id,name,inn,archived,created_at) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(id) DO UPDATE SET name=excluded.name,inn=excluded.inn,archived=excluded.archived WHERE organization.tenant_id=$2`, e.ID, t, e.Name, e.INN, e.Archived, e.CreatedAt)
	case "departments":
		_, err = r.DB.Q(ctx).Exec(ctx, `INSERT INTO ecosystem.departments(id,tenant_id,business_id,parent_id,name,position,archived,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(id) DO UPDATE SET parent_id=excluded.parent_id,name=excluded.name,position=excluded.position,archived=excluded.archived WHERE ecosystem.departments.tenant_id=$2 AND ecosystem.departments.business_id=$3`, e.ID, t, e.BusinessID, e.ParentID, e.Name, e.Position, e.Archived, e.CreatedAt)
		if err == nil && r.workspaceBusiness != nil {
			return r.recordWorkName(ctx, t, e.ID, e.Name, true)
		}
	default:
		return platform.Fail(422, "invalid_kind", "Неизвестный справочник.")
	}
	if enterpriseNameConflict(err) {
		return nameConflictError()
	}
	if err != nil && isUnique(err) {
		return platform.Fail(409, "catalog_conflict", "Наименование уже занято на этом уровне или ИНН уже существует, в том числе в архиве.")
	}
	return err
}
func isUnique(err error) bool { return storage.Conflict(err) }
func (r *Repository) CatalogEmployee(ctx context.Context, t, id string) error {
	_, err := r.Get(ctx, t, id)
	return err
}
func (r *Repository) CatalogAssign(ctx context.Context, t, b, d, e string, add bool) error {
	if add {
		if _, err := r.DB.Q(ctx).Exec(ctx, `INSERT INTO ecosystem.business_employees VALUES($1,$2,$3) ON CONFLICT DO NOTHING`, t, b, e); err != nil {
			return err
		}
		if d != "" {
			_, err := r.DB.Q(ctx).Exec(ctx, `INSERT INTO ecosystem.department_employees VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING`, t, b, d, e)
			return err
		}
		return nil
	}
	if d == "" {
		if _, err := r.DB.Q(ctx).Exec(ctx, `DELETE FROM ecosystem.department_employees WHERE tenant_id=$1 AND business_id=$2 AND employee_id=$3`, t, b, e); err != nil {
			return err
		}
		_, err := r.DB.Q(ctx).Exec(ctx, `DELETE FROM ecosystem.business_employees WHERE tenant_id=$1 AND business_id=$2 AND employee_id=$3`, t, b, e)
		return err
	}
	_, err := r.DB.Q(ctx).Exec(ctx, `DELETE FROM ecosystem.department_employees WHERE tenant_id=$1 AND business_id=$2 AND department_id=$3 AND employee_id=$4`, t, b, d, e)
	return err
}
func (r *Repository) CatalogLink(ctx context.Context, t, b, o string, add bool) error {
	if add {
		_, err := r.DB.Q(ctx).Exec(ctx, `INSERT INTO `+r.organizationLinksTable()+` VALUES($1,$2,$3) ON CONFLICT DO NOTHING`, t, b, o)
		return err
	}
	_, err := r.DB.Q(ctx).Exec(ctx, `DELETE FROM `+r.organizationLinksTable()+` WHERE tenant_id=$1 AND business_id=$2 AND organization_id=$3`, t, b, o)
	return err
}
func (r *Repository) catalogRequestsTable() string {
	if r.personalCatalog {
		return "ecosystem.personal_catalog_requests"
	}
	return "ecosystem.catalog_requests"
}

func (r *Repository) CatalogRequest(ctx context.Context, t, kind, key string) (string, string, error) {
	var id, fp string
	err := r.DB.Q(ctx).QueryRow(ctx, `SELECT coalesce(max(item_id::text),''),coalesce(max(fingerprint),'') FROM `+r.catalogRequestsTable()+` WHERE tenant_id=$1 AND kind=$2 AND request_key=$3`, t, kind, key).Scan(&id, &fp)
	return id, fp, err
}
func (r *Repository) CatalogRemember(ctx context.Context, t, kind, key, id, fp string) error {
	_, err := r.DB.Q(ctx).Exec(ctx, `INSERT INTO `+r.catalogRequestsTable()+` VALUES($1,$2,$3,$4,$5)`, t, kind, key, fp, id)
	return err
}
