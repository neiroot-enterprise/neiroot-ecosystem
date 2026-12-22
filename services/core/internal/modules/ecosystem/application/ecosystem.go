package application

import (
	"context"
	"neiroot/internal/contracts"
	"neiroot/internal/platform"
	"neiroot/internal/security"
	"neiroot/services/core/internal/modules/ecosystem/domain"
	"strings"
)

type Repository interface {
	Create(context.Context, domain.Employee) error
	Get(context.Context, string, string) (domain.Employee, error)
	ByKey(context.Context, string, string) (domain.Employee, bool, error)
	List(context.Context, string, string, int, int) ([]domain.Employee, int, error)
	Link(context.Context, string, string, string, string) error
}
type Grant struct {
	Role, InvitationState, Subject string
	Revoked                        bool
}
type Access interface {
	Authorize(context.Context, string, string, bool) error
	EnsureGrant(context.Context, string, string, string, string) error
	Grants(context.Context, string, []string) (map[string]Grant, error)
	Activate(context.Context, string, string, string) error
	Issue(context.Context, string, string) (string, error)
}
type Identity interface {
	Provision(context.Context, string, security.PersonName, string, string, string) (string, error)
}
type Transactions interface {
	Within(context.Context, string, func(context.Context) error) error
}
type Service struct {
	Photos            PhotoLookup
	Repo              Repository
	Access            Access
	Identity          Identity
	Tx                Transactions
	PublicURL         string
	Workspace         bool
	AuthorizeCreation func(context.Context, string, string, Input) error
	AuthorizeEmployee func(context.Context, string, string, string) error
}
type Employee = contracts.Employee
type Input = contracts.CreateEmployeeInput
type Result = contracts.CreateEmployeeResult

func dto(e domain.Employee, g Grant) Employee {
	return Employee{ID: e.ID, FullName: e.FullName, LastName: e.LastName, FirstName: e.FirstName, MiddleName: e.MiddleName, Phone: e.Phone, Email: e.Email, Role: contracts.Role(g.Role), AccessState: e.AccessState, InvitationState: g.InvitationState, CreatedAt: e.CreatedAt}
}
func (s *Service) List(ctx context.Context, subject, tenant, search string, limit, offset int) (any, error) {
	var result any
	err := s.Tx.Within(ctx, tenant, func(ctx context.Context) error {
		if err := s.Access.Authorize(ctx, tenant, subject, s.Workspace); err != nil {
			return err
		}
		rows, total, err := s.Repo.List(ctx, tenant, search, limit, offset)
		if err != nil {
			return err
		}
		ids := make([]string, len(rows))
		for i, e := range rows {
			ids[i] = e.ID
		}
		grants, err := s.Access.Grants(ctx, tenant, ids)
		if err != nil {
			return err
		}
		items := make([]Employee, 0, len(rows))
		var visible []*Employee
		var subjects []string
		for _, e := range rows {
			items = append(items, dto(e, grants[e.ID]))
			if g := grants[e.ID]; !g.Revoked && g.Subject != "" {
				visible = append(visible, &items[len(items)-1])
				subjects = append(subjects, g.Subject)
			}
		}
		if err := s.Photos.attach(ctx, visible, subjects); err != nil {
			return err
		}
		result = contracts.EmployeeList{Items: items, Total: total, Limit: limit, Offset: offset}
		return nil
	})
	return result, err
}
func (s *Service) Get(ctx context.Context, subject, tenant, id string) (Employee, error) {
	return s.get(ctx, subject, tenant, id, func(ctx context.Context, item *Employee, linkedSubject string) error {
		return s.Photos.attach(ctx, []*Employee{item}, []string{linkedSubject})
	})
}

// GetPhotoPreview uses the same visibility and membership rules as the employee card.
func (s *Service) GetPhotoPreview(ctx context.Context, subject, tenant, id string, load func(context.Context, string) (string, error)) (string, error) {
	var photo string
	_, err := s.get(ctx, subject, tenant, id, func(ctx context.Context, _ *Employee, linkedSubject string) error {
		var err error
		photo, err = load(ctx, linkedSubject)
		return err
	})
	return photo, err
}

func (s *Service) get(ctx context.Context, subject, tenant, id string, attach func(context.Context, *Employee, string) error) (Employee, error) {
	var result Employee
	err := s.Tx.Within(ctx, tenant, func(ctx context.Context) error {
		authorize := func() error { return s.Access.Authorize(ctx, tenant, subject, false) }
		if s.AuthorizeEmployee != nil {
			authorize = func() error { return s.AuthorizeEmployee(ctx, tenant, subject, id) }
		}
		if err := authorize(); err != nil {
			return err
		}
		e, err := s.Repo.Get(ctx, tenant, id)
		if err != nil {
			return err
		}
		g, err := s.Access.Grants(ctx, tenant, []string{id})
		if err != nil {
			return err
		}
		result = dto(e, g[id])
		if grant := g[id]; !grant.Revoked && grant.Subject != "" {
			return attach(ctx, &result, grant.Subject)
		}
		return nil
	})
	return result, err
}

// TransferProfile supplies the target workspace with the connected employee's
// identity inside the source transaction. It is never a directory response.
func (s *Service) TransferProfile(ctx context.Context, actor, tenant, id string) (Employee, error) {
	if err := s.Access.Authorize(ctx, tenant, actor, false); err != nil {
		return Employee{}, err
	}
	record, err := s.Repo.Get(ctx, tenant, id)
	if err != nil {
		return Employee{}, err
	}
	return dto(record, Grant{}), nil
}

func (s *Service) Create(ctx context.Context, subject, tenant, key string, input Input) (Result, error) {
	return s.create(ctx, subject, tenant, key, input, "", nil, nil)
}

// CreateForAssignment runs inside the target workspace's assignment transaction.
// The card uses the source account once its subject is available.
func (s *Service) CreateForAssignment(ctx context.Context, tenant, subject string, person Employee) (string, error) {
	employee, err := EmployeeProfile(security.PersonName{
		LastName: person.LastName, FirstName: person.FirstName, MiddleName: person.MiddleName,
	}, person.Phone, person.Email)
	if err != nil {
		return "", err
	}
	employee.ID, employee.TenantID, employee.AccessState = platform.UUID(), tenant, "pending"
	if subject != "" {
		employee.AccessState = "active"
	}
	if err := s.Repo.Create(ctx, employee); err != nil {
		return "", err
	}
	if err := s.Access.EnsureGrant(ctx, tenant, employee.ID, employee.Email, "user"); err != nil {
		return "", err
	}
	if subject == "" {
		return employee.ID, nil
	}
	return employee.ID, s.Access.Activate(ctx, tenant, employee.ID, subject)
}

func (s *Service) create(ctx context.Context, subject, tenant, key string, input Input, assignmentScope string, checkPlacements func(context.Context, string) error, onCreate func(context.Context, domain.Employee) error) (Result, error) {
	var result Result
	if len(key) < 16 || len(key) > 100 {
		return result, platform.Fail(400, "idempotency_required", "Необходим ключ повторной отправки.")
	}
	if input.Role != "admin" && input.Role != "user" {
		return result, platform.Fail(422, "invalid_role", "Выберите роль администратора или пользователя.")
	}
	if input.Mode != "password" && input.Mode != "invite" {
		return result, platform.Fail(422, "invalid_mode", "Выберите способ подключения.")
	}
	if input.Mode == "password" {
		if err := ValidateEmployeePassword(input.Password); err != nil {
			return result, err
		}
	}
	e, err := EmployeeProfile(security.PersonName{LastName: input.LastName, FirstName: input.FirstName, MiddleName: input.MiddleName}, input.Phone, input.Email)
	if err != nil {
		return result, err
	}
	e.ID, e.TenantID, e.AccessState, e.IdempotencyKey = platform.UUID(), tenant, "pending", key
	var legacyFingerprint string
	if s.Workspace {
		legacyFingerprint = string(input.Mode) + ":" + string(input.Role)
		e.RequestFingerprint = e.CreationFingerprint(legacyFingerprint + assignmentScope)
	}
	localHire := s.AuthorizeCreation != nil
	authorize := func(ctx context.Context) error {
		if localHire {
			return s.AuthorizeCreation(ctx, tenant, subject, input)
		}
		return s.Access.Authorize(ctx, tenant, subject, true)
	}
	readCreated := func(ctx context.Context) error {
		record, err := s.Repo.Get(ctx, tenant, e.ID)
		if err != nil {
			return err
		}
		grants, err := s.Access.Grants(ctx, tenant, []string{e.ID})
		if err != nil {
			return err
		}
		result.Employee = dto(record, grants[e.ID])
		return nil
	}
	delegatedInvite := localHire && input.Mode == "invite"
	completeInvite := func(ctx context.Context) error {
		if !delegatedInvite {
			return nil
		}
		if result.InvitationURL == "" {
			if invitations, ok := s.Access.(interface {
				ExistingEmployeeInvitation(context.Context, string, string) (string, error)
			}); ok {
				url, err := invitations.ExistingEmployeeInvitation(ctx, tenant, e.ID)
				if err != nil {
					return err
				}
				result.InvitationURL = url
			}
		}
		return readCreated(ctx)
	}
	err = s.Tx.Within(ctx, tenant, func(ctx context.Context) error {
		if err := authorize(ctx); err != nil {
			return err
		}

		// Serialize only the same tenant/key; uniqueness also protects concurrent distinct requests.
		if lock, ok := s.Repo.(interface {
			Lock(context.Context, string, string) error
		}); ok {
			if err := lock.Lock(ctx, tenant, key); err != nil {
				return err
			}
		}
		prior, found, err := s.Repo.ByKey(ctx, tenant, key)
		if err != nil {
			return err
		}
		if found {
			matches := s.Workspace && prior.RequestFingerprint == e.RequestFingerprint
			legacyMatches := assignmentScope == "" && prior.RequestFingerprint == legacyFingerprint && prior.SameProfile(e)
			if !matches && !legacyMatches {
				return platform.Fail(409, "idempotency_conflict", "Этот ключ уже использован для другой карточки.")
			}
			if checkPlacements != nil {
				if err := checkPlacements(ctx, prior.ID); err != nil {
					return err
				}
			}
			e = prior
			if s.Workspace {
				grants, err := s.Access.Grants(ctx, tenant, []string{e.ID})
				if err != nil {
					return err
				}
				e.Subject = grants[e.ID].Subject
			}
			return completeInvite(ctx)
		}
		if err = s.Repo.Create(ctx, e); err != nil {
			return err
		}
		if err = s.Access.EnsureGrant(ctx, tenant, e.ID, e.Email, string(input.Role)); err != nil {
			return err
		}
		if checkPlacements != nil {
			if err := checkPlacements(ctx, e.ID); err != nil {
				return err
			}
		}
		if onCreate != nil {
			if err := onCreate(ctx, e); err != nil {
				return err
			}
		}
		if input.Mode == "invite" {
			token, err := s.Access.Issue(ctx, tenant, e.ID)
			if err != nil {
				return err
			}
			result.InvitationURL = platform.EmployeeInvitationURL(s.PublicURL, s.Workspace, tenant, token)
		}
		return completeInvite(ctx)
	})
	if delegatedInvite || err != nil {
		return result, err
	}
	if input.Mode == "password" && e.Subject == "" {
		sub, provisionErr := s.Identity.Provision(ctx, e.ID, security.PersonName{LastName: e.LastName, FirstName: e.FirstName, MiddleName: e.MiddleName}, e.Phone, e.Email, input.Password)
		if provisionErr != nil {
			_ = s.Tx.Within(ctx, tenant, func(ctx context.Context) error { return s.Repo.Link(ctx, tenant, e.ID, "", "error") })
			if s.Workspace {
				result.Employee.ID = e.ID
			}
			return result, provisionErr
		}
		err = s.Tx.Within(ctx, tenant, func(ctx context.Context) error {
			if err := authorize(ctx); err != nil {
				return err
			}
			if err := s.Access.Activate(ctx, tenant, e.ID, sub); err != nil {
				return err
			}
			return s.Repo.Link(ctx, tenant, e.ID, sub, "active")
		})
		if err != nil {
			return result, err
		}
	}
	if s.Workspace && input.Mode == "invite" && result.InvitationURL == "" {
		if invitation, ok := s.Access.(interface {
			ExistingEmployeeInvitation(context.Context, string, string) (string, error)
		}); ok {
			if err := s.Tx.Within(ctx, tenant, func(ctx context.Context) error {
				if err := s.Access.Authorize(ctx, tenant, subject, true); err != nil {
					return err
				}
				var err error
				result.InvitationURL, err = invitation.ExistingEmployeeInvitation(ctx, tenant, e.ID)
				return err
			}); err != nil {
				return result, err
			}
		}
	}
	if localHire {
		err = s.Tx.Within(ctx, tenant, func(ctx context.Context) error {
			if err := authorize(ctx); err != nil {
				return err
			}
			return readCreated(ctx)
		})
		return result, err
	}
	result.Employee, err = s.Get(ctx, subject, tenant, e.ID)
	return result, err
}

// Used only by authenticated onboarding/invitation scenarios through an internal module port.
func (s *Service) AddOwner(ctx context.Context, tenant string, p security.Principal) (string, error) {
	e := domain.Employee{ID: platform.UUID(), TenantID: tenant, Subject: p.Subject, FullName: p.FullName, LastName: p.LastName, FirstName: p.FirstName, MiddleName: p.MiddleName, Phone: p.Phone, Email: p.Email, AccessState: "active", IdempotencyKey: "owner:" + p.Subject}
	if s.Workspace {
		e.IdempotencyKey = ""
		e.Email = strings.ToLower(strings.TrimSpace(e.Email))
		if e.FullName == "" {
			e.FullName = strings.TrimSpace(e.LastName + " " + e.FirstName)
		}
	}
	if err := e.Validate(); err != nil {
		return "", platform.Fail(422, "invalid_profile", "Заполните профиль аккаунта.")
	}
	return e.ID, s.Repo.Create(ctx, e)
}
func (s *Service) Link(ctx context.Context, tenant, id, subject string) error {
	return s.Repo.Link(ctx, tenant, id, subject, "active")
}
func (s *Service) Pending(ctx context.Context, tenant, id string) error {
	return s.Repo.Link(ctx, tenant, id, "", "pending")
}
