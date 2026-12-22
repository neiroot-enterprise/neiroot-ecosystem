package application

import (
	"context"
	"testing"
	"time"

	"neiroot/internal/security"
)

// The discovery query can return a reminder just before revocation or account
// reassignment. The locked state must win over that earlier result.
type inboxFixture struct {
	Transactions
	Repository
	InvitationRegistrations
	current           Invitation
	registration      InvitationRegistration
	declined, cleared bool
}

func (f *inboxFixture) Within(ctx context.Context, _ string, fn func(context.Context) error) error {
	return fn(ctx)
}
func (f *inboxFixture) LockGrant(context.Context, string, string) error { return nil }
func (f *inboxFixture) Lookup(context.Context, string, bool) (Invitation, error) {
	return f.current, nil
}
func (f *inboxFixture) RegisteredInvitations(context.Context, string, string, string) ([]Invitation, error) {
	return []Invitation{{ID: "invite", TenantID: "team", EmployeeID: "employee"}}, nil
}
func (f *inboxFixture) Registration(context.Context, Invitation) (InvitationRegistration, error) {
	return f.registration, nil
}
func (f *inboxFixture) Decline(_ context.Context, id, subject string) error {
	f.declined = id == "invite" && subject == "account"
	return nil
}
func (f *inboxFixture) ClearRegistration(_ context.Context, tenant, employee string) error {
	f.cleared = tenant == "team" && employee == "employee"
	return nil
}
func TestInboxDecisionChecksLockedRegistration(t *testing.T) {
	actor := security.Principal{Subject: "account", Email: "team@example.test"}
	for _, scenario := range []string{"decline", "different account", "different email", "new invitation", "expired", "revoked", "already accepted"} {
		t.Run(scenario, func(t *testing.T) {
			now := time.Now()
			f := &inboxFixture{current: Invitation{ID: "invite", TenantID: "team", EmployeeID: "employee", ExpiresAt: now.Add(time.Hour)}, registration: InvitationRegistration{Subject: actor.Subject, OperationID: "invite"}}
			f.registration.Profile.Email = actor.Email
			switch scenario {
			case "different account":
				f.registration.Subject = "other"
			case "different email":
				f.registration.Profile.Email = "other@example.test"
			case "new invitation":
				f.registration.OperationID = "previous"
			case "expired":
				f.current.ExpiresAt = now
			case "revoked":
				f.current.Revoked = true
			case "already accepted":
				f.current.AcceptedBy = actor.Subject
			}
			s := Service{Repo: f, Tx: f, Registrations: f, Inbox: f, Workspace: true, Now: func() time.Time { return now }, CheckMutation: func() error { return nil }}
			_, err := s.DecideInvitation(context.Background(), actor, "team", "invite", false)
			if scenario == "decline" {
				if err != nil || !f.declined || !f.cleared {
					t.Fatalf("decline not recorded: %v", err)
				}
				return
			}
			if err == nil || f.declined || f.cleared {
				t.Fatal("stale decision changed the invitation")
			}
			if _, err = s.DecideInvitation(context.Background(), actor, "team", "invite", true); err == nil {
				t.Fatal("accepted a stale invitation")
			}
		})
	}
}
