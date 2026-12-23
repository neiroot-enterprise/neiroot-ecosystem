package application

import (
	"context"
	"strings"
	"time"

	"neiroot/internal/platform"
	"neiroot/internal/security"
	"neiroot/services/core/internal/modules/settings/domain"
)

type InvitationInbox interface {
	RegisteredInvitations(context.Context, string, string, string) ([]Invitation, error)
	Decline(context.Context, string, string, string, string) error
	DeclineEvent(context.Context, string, string, string, string) (DeclineEvent, error)
}

type EnterpriseOwner interface {
	OwnerIdentity(context.Context, string) (string, string, error)
}

type DeclineEvent struct {
	EmployeeID string
	OccurredAt time.Time
}

// The original recipient must still own this enterprise. The employee card
// authorizes its own reads separately, including changes since the event.
func (s *Service) InvitationDecline(ctx context.Context, p security.Principal, tenant, id string) (DeclineEvent, error) {
	var event DeclineEvent
	err := s.Tx.Within(ctx, tenant, func(ctx context.Context) error {
		issuer, owner, err := s.Owner.OwnerIdentity(ctx, tenant)
		if err != nil {
			return err
		}
		if owner == p.Subject && issuer == s.WorkspaceIssuer {
			event, err = s.Inbox.DeclineEvent(ctx, tenant, id, issuer, owner)
			if err != nil {
				return err
			}
		}
		if event.EmployeeID == "" {
			return platform.Fail(404, "event_unavailable", "Это уведомление недоступно.")
		}
		return nil
	})
	return event, err
}

func (s *Service) PendingInvitations(ctx context.Context, p security.Principal, tenant string) (items []Invitation, err error) {
	err = s.Tx.Within(ctx, tenant, func(ctx context.Context) error {
		var e error
		items, e = s.Inbox.RegisteredInvitations(ctx, tenant, p.Subject, p.Email)
		return e
	})
	return
}

func (s *Service) DecideInvitation(ctx context.Context, p security.Principal, tenant, id string, accept bool) (domain.Tenant, error) {
	var result domain.Tenant
	if err := s.CheckMutation(); err != nil {
		return result, err
	}
	err := s.Tx.Within(ctx, tenant, func(ctx context.Context) error {
		missing := platform.Fail(404, "invitation_not_found", "Приглашение больше недоступно.")
		items, err := s.Inbox.RegisteredInvitations(ctx, tenant, p.Subject, p.Email)
		if err != nil {
			return err
		}
		for _, inv := range items {
			if inv.ID != id {
				continue
			}
			locked, err := s.lockInvitation(ctx, inv, accept)
			if err != nil {
				return err
			}
			if err = s.valid(locked); err != nil {
				return err
			}
			if locked.ReturningSubject != "" {
				if !locked.returningRecipient(p) {
					return missing
				}
			} else {
				reg, err := s.Registrations.Registration(ctx, locked)
				if err != nil {
					return err
				}
				if reg.OperationID != locked.ID || reg.Subject == "" || reg.Subject != p.Subject || !strings.EqualFold(reg.Profile.Email, p.Email) {
					return missing
				}
			}
			if accept {
				result, err = s.activateInvitation(ctx, p, locked)
				return err
			}
			issuer, owner, err := s.Owner.OwnerIdentity(ctx, tenant)
			if err != nil {
				return err
			}
			if err = s.Inbox.Decline(ctx, locked.ID, p.Subject, issuer, owner); err != nil {
				return err
			}
			return s.Registrations.ClearRegistration(ctx, tenant, locked.EmployeeID)
		}
		return missing
	})
	return result, err
}
