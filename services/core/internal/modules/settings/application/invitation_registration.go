package application

import (
	"context"
	"errors"
	"strings"
	"time"

	"neiroot/internal/contracts"
	"neiroot/internal/platform"
	"neiroot/internal/security"
	ecosystem "neiroot/services/core/internal/modules/ecosystem/application"
	employee "neiroot/services/core/internal/modules/ecosystem/domain"
)

type InvitationRegistration struct {
	OperationID string
	Profile     employee.Employee
	Subject     string
}

type InvitationRegistrations interface {
	Registration(context.Context, Invitation) (InvitationRegistration, error)
	SaveRegistration(context.Context, Invitation, InvitationRegistration) error
	ClearRegistration(context.Context, string, string) error
}

type InvitationProfiles interface {
	Get(context.Context, string, string) (employee.Employee, error)
	CheckInvitationProfile(context.Context, string, string, employee.Employee) error
	ApplyInvitationProfile(context.Context, string, string, employee.Employee) error
}

func (s *Service) resolveWorkspaceInvitation(ctx context.Context, inv Invitation) (contracts.EnterpriseInvitation, error) {
	var result contracts.EnterpriseInvitation
	err := s.Tx.Within(ctx, inv.TenantID, func(ctx context.Context) error {
		locked, err := s.lockInvitation(ctx, inv, false)
		if err != nil {
			return err
		}
		if err := s.valid(locked); err != nil {
			return err
		}
		name, err := s.Repo.TenantName(ctx, inv.TenantID)
		if err != nil {
			return err
		}
		registration, err := s.Registrations.Registration(ctx, inv)
		if err != nil {
			return err
		}
		profile := registration.Profile
		if registration.OperationID == "" {
			profile, err = s.Profiles.Get(ctx, inv.TenantID, inv.EmployeeID)
			if err != nil {
				return err
			}
			profile.Email = locked.Email
		}
		result = contracts.EnterpriseInvitation{
			EnterpriseName: name, Email: profile.Email, ExpiresAt: locked.ExpiresAt,
			LastName: profile.LastName, FirstName: profile.FirstName, MiddleName: profile.MiddleName, Phone: profile.Phone,
			AccountCreated: registration.Subject != "", LoginRequired: locked.ReturningSubject != "",
		}
		return nil
	})
	return result, err
}

func (s *Service) lockInvitation(ctx context.Context, inv Invitation, activating bool) (Invitation, error) {
	lock := s.Repo.LockGrant
	if activating {
		lock = s.Repo.LockGrantForActivation
	}
	if err := lock(ctx, inv.TenantID, inv.EmployeeID); err != nil {
		return Invitation{}, err
	}
	return s.Repo.Lookup(ctx, inv.Hash, true)
}

func (s *Service) RegisterInvitee(ctx context.Context, input contracts.EnterpriseInvitationRegistration) error {
	inv, err := s.lookup(ctx, input.Token)
	if err != nil {
		return err
	}
	if err := s.valid(inv); err != nil {
		return err
	}
	name := security.PersonName{LastName: input.LastName, FirstName: input.FirstName, MiddleName: input.MiddleName}
	profile, err := ecosystem.EmployeeProfile(name, input.Phone, input.Email)
	if err != nil {
		return err
	}
	if input.Password == nil {
		return platform.Fail(422, "invalid_password", "Придумайте пароль для своего аккаунта.")
	}
	if err := ecosystem.ValidateEmployeePassword(*input.Password); err != nil {
		return err
	}

	// Commit the normalized profile and operation ID before provisioning. A retry
	// can recover the same Keycloak account even if its first response was lost.
	registration, err := s.prepareInvitee(ctx, inv, profile)
	if err != nil || registration.Subject != "" {
		return err
	}
	return s.provisionInvitee(ctx, inv, registration, *input.Password)
}

func (s *Service) prepareInvitee(ctx context.Context, inv Invitation, profile employee.Employee) (InvitationRegistration, error) {
	var registration InvitationRegistration
	err := s.Tx.Within(ctx, inv.TenantID, func(ctx context.Context) error {
		locked, err := s.lockInvitation(ctx, inv, false)
		if err != nil {
			return err
		}
		if err := s.valid(locked); err != nil {
			return err
		}
		if locked.ReturningSubject != "" {
			return platform.Fail(409, "login_required", "Войдите в существующий аккаунт, чтобы принять приглашение.")
		}
		registration, err = s.Registrations.Registration(ctx, inv)
		if err != nil {
			return err
		}
		if registration.OperationID != "" {
			if registration.Profile != profile {
				return platform.Fail(409, "registration_profile_changed", "Обновите страницу и продолжите с данными, с которыми началась регистрация.")
			}
			return nil
		}
		if err := s.Profiles.CheckInvitationProfile(ctx, inv.TenantID, inv.EmployeeID, profile); err != nil {
			return err
		}
		registration = InvitationRegistration{OperationID: inv.ID, Profile: profile}
		return s.Registrations.SaveRegistration(ctx, inv, registration)
	})
	return registration, err
}

func (s *Service) provisionInvitee(ctx context.Context, inv Invitation, reservation InvitationRegistration, password string) error {
	var rejected error
	err := s.Tx.Within(ctx, inv.TenantID, func(ctx context.Context) error {
		locked, err := s.lockInvitation(ctx, inv, false)
		if err != nil {
			return err
		}
		if err := s.valid(locked); err != nil {
			return err
		}
		current, err := s.Registrations.Registration(ctx, inv)
		if err != nil {
			return err
		}
		if current.OperationID != reservation.OperationID || current.Profile != reservation.Profile {
			return platform.Fail(409, "registration_profile_changed", "Обновите страницу и повторите регистрацию.")
		}
		if current.Subject != "" {
			return nil
		}
		profile := current.Profile
		name := security.PersonName{LastName: profile.LastName, FirstName: profile.FirstName, MiddleName: profile.MiddleName}
		identityCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
		defer cancel()
		current.Subject, err = s.Identity.Provision(identityCtx, current.OperationID, name, profile.Phone, profile.Email, password)
		if err != nil {
			var failure *platform.Error
			if errors.As(err, &failure) && failure.Code == "account_exists" {
				rejected = platform.Fail(409, "account_exists", "Аккаунт с таким телефоном или email уже существует. Войдите в него с адресом приглашения или исправьте данные.")
				return s.Registrations.ClearRegistration(ctx, inv.TenantID, inv.EmployeeID)
			}
			return err
		}
		return s.Registrations.SaveRegistration(ctx, inv, current)
	})
	if err != nil {
		return err
	}
	return rejected
}

func (inv Invitation) returningRecipient(p security.Principal) bool {
	return inv.ReturningSubject != "" && inv.ReturningSubject == p.Subject && strings.EqualFold(inv.Email, p.Email)
}

func (s *Service) applyInviteeProfile(ctx context.Context, inv Invitation, p security.Principal) error {
	if inv.ReturningSubject != "" {
		if !inv.returningRecipient(p) {
			return invitationEmailMismatch()
		}
		return nil
	}
	registration, err := s.Registrations.Registration(ctx, inv)
	if err != nil {
		return err
	}
	if registration.OperationID == "" {
		if !strings.EqualFold(inv.Email, p.Email) {
			return invitationEmailMismatch()
		}
		return nil
	}
	if registration.Subject == "" {
		return platform.Fail(409, "registration_pending", "Завершите регистрацию по приглашению.")
	}
	if registration.Subject != p.Subject || !strings.EqualFold(registration.Profile.Email, p.Email) {
		return invitationEmailMismatch()
	}
	if err := s.Profiles.ApplyInvitationProfile(ctx, inv.TenantID, inv.EmployeeID, registration.Profile); err != nil {
		return err
	}
	return s.Registrations.ClearRegistration(ctx, inv.TenantID, inv.EmployeeID)
}

func invitationEmailMismatch() error {
	return platform.Fail(403, "invitation_email_mismatch", "Войдите с email, указанным в приглашении.")
}
