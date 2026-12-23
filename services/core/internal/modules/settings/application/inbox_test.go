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
func (f *inboxFixture) LockGrant(context.Context, string, string) error              { return nil }
func (f *inboxFixture) LockGrantForActivation(context.Context, string, string) error { return nil }
func (f *inboxFixture) Lookup(context.Context, string, bool) (Invitation, error) {
	return f.current, nil
}
func (f *inboxFixture) RegisteredInvitations(context.Context, string, string, string) ([]Invitation, error) {
	return []Invitation{{ID: "invite", TenantID: "team", EmployeeID: "employee"}}, nil
}
func (f *inboxFixture) Registration(context.Context, Invitation) (InvitationRegistration, error) {
	return f.registration, nil
}
func (f *inboxFixture) Decline(_ context.Context, id, subject, issuer, owner string) error {
	f.declined = id == "invite" && subject == "account" && issuer == "issuer" && owner == "owner"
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
			s := Service{Repo: f, Tx: f, Registrations: f, Inbox: f, Owner: f, WorkspaceIssuer: "issuer", Workspace: true, Now: func() time.Time { return now }, CheckMutation: func() error { return nil }}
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

func (f *inboxFixture) OwnerIdentity(context.Context, string) (string, string, error) {
	return "issuer", "owner", nil
}
func (f *inboxFixture) DeclineEvent(_ context.Context, tenant, id, issuer, owner string) (DeclineEvent, error) {
	if tenant == "team" && id == "invite" && issuer == "issuer" && owner == "owner" {
		return DeclineEvent{EmployeeID: "employee"}, nil
	}
	return DeclineEvent{}, nil
}

func TestDeclineEventRecipient(t *testing.T) {
	f := &inboxFixture{}
	for _, tc := range []struct {
		tenant, id, issuer, subject string
		allowed                     bool
	}{
		{"team", "invite", "issuer", "owner", true},
		{"other", "invite", "issuer", "owner", false},
		{"team", "unknown", "issuer", "owner", false},
		{"team", "invite", "different", "owner", false},
		{"team", "invite", "issuer", "account", false},
	} {
		s := Service{Tx: f, Inbox: f, Owner: f, WorkspaceIssuer: tc.issuer}
		event, err := s.InvitationDecline(context.Background(), security.Principal{Subject: tc.subject}, tc.tenant, tc.id)
		if (err == nil) != tc.allowed || (event.EmployeeID == "employee") != tc.allowed {
			t.Errorf("%+v: %v, %v", tc, event, err)
		}
	}
}

func TestReturningInvitationDoesNotReuseRegistration(t *testing.T) {
	inv := Invitation{ID: "invite", TenantID: "team", EmployeeID: "employee", Email: "team@example.test", ReturningSubject: "account", ExpiresAt: time.Now().Add(time.Hour)}
	for _, test := range []struct {
		name, email, subject string
		allowed              bool
	}{
		{"same account", "TEAM@example.test", "account", true},
		{"different email", "different@example.test", "account", false},
		{"different account", "team@example.test", "other", false},
	} {
		t.Run(test.name, func(t *testing.T) {
			f := &inboxFixture{current: inv}
			s := Service{Repo: f, Tx: f, Registrations: f, Inbox: f, Owner: f, Workspace: true, CheckMutation: func() error { return nil }}
			actor := security.Principal{Email: test.email, Subject: test.subject}
			ctx := context.Background()
			if err := s.applyInviteeProfile(ctx, inv, actor); (err == nil) != test.allowed {
				t.Fatalf("link acceptance: %v", err)
			}
			_, err := s.DecideInvitation(ctx, actor, "team", "invite", false)
			if (err == nil) != test.allowed || f.declined != test.allowed || f.cleared != test.allowed {
				t.Fatalf("repeat decline: %v", err)
			}
			if !test.allowed {
				if _, err = s.DecideInvitation(ctx, actor, "team", "invite", true); err == nil {
					t.Fatal("wrong recipient accepted")
				}
			}
		})
	}
}
