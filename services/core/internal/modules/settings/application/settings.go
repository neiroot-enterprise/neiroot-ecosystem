package application

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"neiroot/internal/platform"
	"neiroot/internal/security"
	ecosystem "neiroot/services/core/internal/modules/ecosystem/application"
	"neiroot/services/core/internal/modules/settings/domain"
	"strings"
	"time"
)

type Invitation struct {
	ID, TenantID, EmployeeID, Email, Hash, AcceptedBy string
	ReturningSubject                                  string `json:"-"`
	Token                                             string `json:"-"`
	ExpiresAt                                         time.Time
	Revoked                                           bool
}
type Repository interface {
	ListTenants(context.Context, string) ([]domain.Tenant, error)
	OwnerTenant(context.Context, string) (domain.Tenant, bool, error)
	CreateTenant(context.Context, domain.Tenant, string) error
	TenantName(context.Context, string) (string, error)
	Role(context.Context, string, string) (domain.Role, error)
	EnsureGrant(context.Context, string, string, string, domain.Role, string) error
	Grants(context.Context, string, []string) (map[string]domain.Grant, error)
	Activate(context.Context, string, string, string) error
	ChangeRole(context.Context, string, string, domain.Role, string) error
	Issue(context.Context, Invitation) error
	Lookup(context.Context, string, bool) (Invitation, error)
	CurrentInvitation(context.Context, string, string) (Invitation, error)
	Accept(context.Context, string, string) error
	Revoke(context.Context, string, string) error
	LockOwner(context.Context, string) error
	LockGrant(context.Context, string, string) error
}
type Transactions interface {
	Within(context.Context, string, func(context.Context) error) error
	ForSubject(context.Context, string) context.Context
	ForInvitation(context.Context, string) context.Context
}
type Employees interface {
	AddOwner(context.Context, string, security.Principal) (string, error)
	Link(context.Context, string, string, string) error
	Pending(context.Context, string, string) error
}
type Service struct {
	Repo                      Repository
	Tx                        Transactions
	Employees                 Employees
	PublicURL                 string
	Now                       func() time.Time
	Workspace                 bool
	ResolveRolePeriod         func(context.Context, string, string, string) (string, error)
	CheckMutation             func() error
	AuthorizeInvitationAccess func(context.Context, string, string) error
	EmployeeEmail             func(context.Context, string, string) (string, error)
	Registrations             InvitationRegistrations
	Inbox                     InvitationInbox
	Owner                     EnterpriseOwner
	WorkspaceIssuer           string
	Profiles                  InvitationProfiles
	Identity                  ecosystem.Identity
}

func (s *Service) clock() time.Time {
	if s.Now != nil {
		return s.Now()
	}
	return time.Now()
}
func hash(token string) string { v := sha256.Sum256([]byte(token)); return hex.EncodeToString(v[:]) }
func (s *Service) Authorize(ctx context.Context, tenant, subject string, manage bool) error {
	role, err := s.Repo.Role(ctx, tenant, subject)
	if err != nil {
		return err
	}
	if manage && !role.CanManage() {
		return platform.Fail(403, "forbidden", "Изменения доступны владельцу и администратору экосистемы.")
	}
	if manage && s.CheckMutation != nil {
		return s.CheckMutation()
	}
	return nil
}
func (s *Service) EnsureGrant(ctx context.Context, tenant, employee, email, role string) error {
	return s.Repo.EnsureGrant(ctx, tenant, employee, email, domain.Role(role), "")
}
func (s *Service) Grants(ctx context.Context, tenant string, ids []string) (map[string]ecosystem.Grant, error) {
	items, err := s.Repo.Grants(ctx, tenant, ids)
	result := map[string]ecosystem.Grant{}
	for id, g := range items {
		result[id] = ecosystem.Grant{Role: string(g.Role), InvitationState: g.InvitationState, Subject: g.Subject, Revoked: g.AccessRevoked}
	}
	return result, err
}
func (s *Service) Activate(ctx context.Context, tenant, employee, subject string) error {
	return s.Repo.Activate(ctx, tenant, employee, subject)
}

// LinkAssignmentAccount completes a card already prepared by an assignment
// operation. The caller has verified the account and card against that operation.
func (s *Service) LinkAssignmentAccount(ctx context.Context, tenant, employee, subject string, awaitingAccount bool) error {
	if err := s.Repo.LockGrant(ctx, tenant, employee); err != nil {
		return err
	}
	grants, err := s.Repo.Grants(ctx, tenant, []string{employee})
	if err != nil {
		return err
	}
	grant := grants[employee]
	if grant.Subject == subject {
		return nil
	}
	if grant.Subject != "" || !grant.Role.Assignable() || (!awaitingAccount && grant.Role != domain.User) {
		return platform.Fail(409, "target_account_changed", "Карточка назначения или её роль изменилась.")
	}
	invitation := Invitation{TenantID: tenant, EmployeeID: employee}
	if !awaitingAccount {
		invitation, err = s.Repo.CurrentInvitation(ctx, tenant, employee)
		if err != nil {
			return err
		}
		if invitation.Revoked {
			return platform.Fail(409, "invitation_inactive", "Приглашение для этого назначения отменено.")
		}
	}
	registration, err := s.Registrations.Registration(ctx, invitation)
	if err != nil {
		return err
	}
	if registration.OperationID != "" {
		return platform.Fail(409, "invitation_registration_started", "Для этой карточки уже начата регистрация по приглашению.")
	}
	if err := s.Repo.Activate(ctx, tenant, employee, subject); err != nil {
		return err
	}
	if err := s.Employees.Link(ctx, tenant, employee, subject); err != nil {
		return err
	}
	return s.Repo.Revoke(ctx, tenant, employee)
}
func (s *Service) ListTenants(ctx context.Context, p security.Principal) ([]domain.Tenant, error) {
	var items []domain.Tenant
	err := s.Tx.Within(s.Tx.ForSubject(ctx, p.Subject), "", func(ctx context.Context) error {
		var err error
		items, err = s.Repo.ListTenants(ctx, p.Subject)
		return err
	})
	return items, err
}
func (s *Service) Onboard(ctx context.Context, p security.Principal, name string) (domain.Tenant, error) {
	name = strings.TrimSpace(name)
	var tenant domain.Tenant
	if name == "" || len([]rune(name)) > 120 {
		return tenant, platform.Fail(422, "invalid_tenant_name", "Название экосистемы должно содержать от 1 до 120 символов.")
	}
	id := platform.UUID()
	ctx = s.Tx.ForSubject(ctx, p.Subject)
	err := s.Tx.Within(ctx, id, func(ctx context.Context) error {
		if err := s.Repo.LockOwner(ctx, p.Subject); err != nil {
			return err
		}
		existing, found, err := s.Repo.OwnerTenant(ctx, p.Subject)
		if err != nil {
			return err
		}
		if found {
			tenant = existing
			return nil
		}
		tenant = domain.Tenant{ID: id, Name: name, Role: domain.Owner}
		if err = s.Repo.CreateTenant(ctx, tenant, p.Subject); err != nil {
			return err
		}
		employee, err := s.Employees.AddOwner(ctx, id, p)
		if err != nil {
			return err
		}
		return s.Repo.EnsureGrant(ctx, id, employee, p.Email, domain.Owner, p.Subject)
	})
	return tenant, err
}
func (s *Service) ChangeRole(ctx context.Context, p security.Principal, tenant, employee, role string) error {
	return s.ChangePeriodRole(ctx, p, tenant, employee, role, "")
}

func (s *Service) ChangePeriodRole(ctx context.Context, p security.Principal, tenant, employee, role, expectedPeriod string) error {
	if !domain.Role(role).Assignable() {
		return platform.Fail(422, "invalid_role", "Можно назначить только администратора или пользователя.")
	}
	return s.Tx.Within(ctx, tenant, func(ctx context.Context) error {
		actorRole, err := s.Repo.Role(ctx, tenant, p.Subject)
		if err != nil {
			return err
		}
		if actorRole != domain.Owner {
			return platform.Fail(403, "forbidden", "Изменять роль может только владелец.")
		}
		if s.CheckMutation != nil {
			if err := s.CheckMutation(); err != nil {
				return err
			}
		}
		var period string
		if s.ResolveRolePeriod != nil {
			period, err = s.ResolveRolePeriod(ctx, tenant, employee, expectedPeriod)
			if err != nil {
				return err
			}
		}
		return s.Repo.ChangeRole(ctx, tenant, employee, domain.Role(role), period)
	})
}
func (s *Service) Issue(ctx context.Context, tenant, employee string) (string, error) {
	if err := s.Repo.LockGrant(ctx, tenant, employee); err != nil {
		return "", err
	}
	grants, err := s.Repo.Grants(ctx, tenant, []string{employee})
	if err != nil {
		return "", err
	}
	grant, ok := grants[employee]
	if !ok {
		return "", platform.Fail(404, "employee_not_found", "Сотрудник не найден.")
	}
	if grant.Subject != "" {
		return "", platform.Fail(409, "already_active", "Сотрудник уже подключён к экосистеме.")
	}
	if s.EmployeeEmail != nil {
		grant.Email, err = s.EmployeeEmail(ctx, tenant, employee)
		if err != nil {
			return "", err
		}
	}
	token := platform.Random()
	inv := Invitation{ID: platform.UUID(), TenantID: tenant, EmployeeID: employee, Email: grant.Email, Hash: hash(token), Token: token, ExpiresAt: s.clock().Add(7 * 24 * time.Hour)}
	return token, s.Repo.Issue(ctx, inv)
}

func (s *Service) InvitationLink(ctx context.Context, p security.Principal, tenant, employee string) (Invitation, error) {
	return s.invitationLink(ctx, p, tenant, employee, false)
}

// RefreshInvitation rotates only an expired, still-pending invitation.
// The grant lock makes concurrent refreshes and cancellation serialize.
func (s *Service) RefreshInvitation(ctx context.Context, p security.Principal, tenant, employee string) (Invitation, error) {
	return s.invitationLink(ctx, p, tenant, employee, true)
}

func (s *Service) authorizeInvitationAccess(ctx context.Context, tenant, subject string) error {
	if s.AuthorizeInvitationAccess != nil {
		return s.AuthorizeInvitationAccess(ctx, tenant, subject)
	}
	return s.Authorize(ctx, tenant, subject, true)
}

func (s *Service) invitationLink(ctx context.Context, p security.Principal, tenant, employee string, refresh bool) (Invitation, error) {
	var inv Invitation
	err := s.Tx.Within(ctx, tenant, func(ctx context.Context) error {
		if err := s.authorizeInvitationAccess(ctx, tenant, p.Subject); err != nil {
			return err
		}
		if err := s.Repo.LockGrant(ctx, tenant, employee); err != nil {
			return err
		}
		grants, err := s.Repo.Grants(ctx, tenant, []string{employee})
		if err != nil {
			return err
		}
		if grants[employee].Subject != "" {
			return platform.Fail(409, "already_active", "Сотрудник уже подключён к экосистеме.")
		}
		inv, err = s.Repo.CurrentInvitation(ctx, tenant, employee)
		if err != nil {
			return err
		}
		if refresh && !inv.Revoked && inv.AcceptedBy == "" && !s.clock().Before(inv.ExpiresAt) {
			if _, err := s.Issue(ctx, tenant, employee); err != nil {
				return err
			}
			inv, err = s.Repo.CurrentInvitation(ctx, tenant, employee)
			if err != nil {
				return err
			}
		}
		if err := s.valid(inv); err != nil {
			return err
		}
		if inv.Token == "" {
			return platform.Fail(503, "invitation_unavailable", "Не удалось загрузить ссылку приглашения.")
		}
		return nil
	})
	return inv, err
}
func (s *Service) Reissue(ctx context.Context, p security.Principal, tenant, employee string) (string, error) {
	var token string
	err := s.Tx.Within(ctx, tenant, func(ctx context.Context) error {
		if err := s.Authorize(ctx, tenant, p.Subject, true); err != nil {
			return err
		}
		var err error
		token, err = s.Issue(ctx, tenant, employee)
		if err != nil {
			return err
		}
		return s.Employees.Pending(ctx, tenant, employee)
	})
	if err != nil {
		return "", err
	}
	return platform.EmployeeInvitationURL(s.PublicURL, s.Workspace, tenant, token), nil
}
func (s *Service) Revoke(ctx context.Context, p security.Principal, tenant, employee string) error {
	return s.Tx.Within(ctx, tenant, func(ctx context.Context) error {
		if err := s.authorizeInvitationAccess(ctx, tenant, p.Subject); err != nil {
			return err
		}
		if err := s.Repo.LockGrant(ctx, tenant, employee); err != nil {
			return err
		}
		grants, err := s.Repo.Grants(ctx, tenant, []string{employee})
		if err != nil {
			return err
		}
		if _, ok := grants[employee]; !ok {
			return platform.Fail(404, "employee_not_found", "Сотрудник не найден.")
		}
		if s.Registrations != nil {
			if err := s.Registrations.ClearRegistration(ctx, tenant, employee); err != nil {
				return err
			}
		}
		return s.Repo.Revoke(ctx, tenant, employee)
	})
}
func (s *Service) lookup(ctx context.Context, token string) (Invitation, error) {
	var inv Invitation
	if len(token) != 64 {
		return inv, platform.Fail(404, "invitation_not_found", "Приглашение не найдено.")
	}
	err := s.Tx.Within(s.Tx.ForInvitation(ctx, hash(token)), "", func(ctx context.Context) error {
		var err error
		inv, err = s.Repo.Lookup(ctx, hash(token), false)
		return err
	})
	return inv, err
}
func (s *Service) valid(inv Invitation) error {
	if inv.Revoked {
		return platform.Fail(410, "invitation_revoked", "Приглашение отменено. Попросите новую ссылку.")
	}
	if inv.AcceptedBy != "" {
		return platform.Fail(409, "invitation_accepted", "Приглашение уже принято.")
	}
	if !s.clock().Before(inv.ExpiresAt) {
		return platform.Fail(410, "invitation_expired", "Срок приглашения истёк. Попросите новую ссылку.")
	}
	return nil
}
func (s *Service) Resolve(ctx context.Context, token string) (any, error) {
	inv, err := s.lookup(ctx, token)
	if err != nil {
		return nil, err
	}
	if err = s.valid(inv); err != nil {
		return nil, err
	}
	if s.Workspace {
		return s.resolveWorkspaceInvitation(ctx, inv)
	}
	var name string
	err = s.Tx.Within(ctx, inv.TenantID, func(ctx context.Context) error {
		var err error
		name, err = s.Repo.TenantName(ctx, inv.TenantID)
		return err
	})
	return map[string]any{"tenantName": name, "email": inv.Email, "expiresAt": inv.ExpiresAt}, err
}
func (s *Service) Accept(ctx context.Context, p security.Principal, token string) (domain.Tenant, error) {
	var tenant domain.Tenant
	inv, err := s.lookup(ctx, token)
	if err != nil {
		return tenant, err
	}
	if !s.Workspace && !strings.EqualFold(inv.Email, p.Email) {
		return tenant, invitationEmailMismatch()
	}
	err = s.Tx.Within(ctx, inv.TenantID, func(ctx context.Context) error {
		locked, err := s.lockInvitation(ctx, inv)
		if err != nil {
			return err
		}
		if locked.AcceptedBy == p.Subject && !locked.Revoked {
			items, err := s.Repo.Grants(ctx, inv.TenantID, []string{inv.EmployeeID})
			if err != nil {
				return err
			}
			name, err := s.Repo.TenantName(ctx, inv.TenantID)
			tenant = domain.Tenant{ID: inv.TenantID, Name: name, Role: items[inv.EmployeeID].Role}
			return err
		}
		if err = s.valid(locked); err != nil {
			return err
		}
		tenant, err = s.activateInvitation(ctx, p, locked)
		return err
	})
	return tenant, err
}

// activateInvitation runs after validation under the membership and invitation locks.
func (s *Service) activateInvitation(ctx context.Context, p security.Principal, inv Invitation) (domain.Tenant, error) {
	var tenant domain.Tenant
	var err error
	if s.Workspace {
		if err := s.applyInviteeProfile(ctx, inv, p); err != nil {
			return tenant, err
		}
	}
	if err = s.Repo.Activate(ctx, inv.TenantID, inv.EmployeeID, p.Subject); err != nil {
		return tenant, err
	}
	if err = s.Employees.Link(ctx, inv.TenantID, inv.EmployeeID, p.Subject); err != nil {
		return tenant, err
	}
	if err = s.Repo.Accept(ctx, inv.ID, p.Subject); err != nil {
		return tenant, err
	}
	items, err := s.Repo.Grants(ctx, inv.TenantID, []string{inv.EmployeeID})
	if err != nil {
		return tenant, err
	}
	name, err := s.Repo.TenantName(ctx, inv.TenantID)
	tenant = domain.Tenant{ID: inv.TenantID, Name: name, Role: items[inv.EmployeeID].Role}
	return tenant, err
}

func (s *Service) ExistingEmployeeInvitation(ctx context.Context, tenant, employee string) (string, error) {
	inv, err := s.Repo.CurrentInvitation(ctx, tenant, employee)
	if err != nil {
		return "", err
	}
	if s.valid(inv) != nil {
		return "", nil
	}
	if inv.Token == "" {
		return "", platform.Fail(503, "invitation_unavailable", "Не удалось загрузить ссылку приглашения.")
	}
	return platform.EmployeeInvitationURL(s.PublicURL, s.Workspace, tenant, inv.Token), nil
}
