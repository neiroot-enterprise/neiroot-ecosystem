package application

import "testing"

func TestParticipationTransition(t *testing.T) {
	active := ParticipationMember{Role: "user"}
	revoked := ParticipationMember{Role: "user", Revoked: true}
	legacy := ParticipationFacts{Active: true, Direct: true}
	closed := ParticipationFacts{Active: true, History: true, Direct: true, Departments: []string{"old"}}
	open := ParticipationFacts{Active: true, Period: "current", History: true}
	for _, tc := range []struct {
		name      string
		member    ParticipationMember
		facts     ParticipationFacts
		published string
		want      transitionAction
		blocked   bool
	}{
		{"no department", active, legacy, "user", transitionAction{importPeriod: true}, false},
		{"admin with two departments", ParticipationMember{Role: "admin"}, ParticipationFacts{Active: true, Direct: true, Departments: []string{"one", "two"}}, "user", transitionAction{importPeriod: true, publish: true}, false},
		{"closed despite legacy links", active, closed, "user", transitionAction{revoke: true, publish: true}, false},
		{"already revoked", revoked, closed, "user", transitionAction{publish: true}, false},
		{"unknown dismissal date", revoked, legacy, "", transitionAction{}, false},
		{"missing publication", active, open, "", transitionAction{publish: true}, false},
		{"repeat", active, open, "user", transitionAction{}, false},
		{"ownership survives", ParticipationMember{Role: "owner"}, ParticipationFacts{Owner: true, History: true}, "", transitionAction{}, false},
		{"unconfirmed employment", active, ParticipationFacts{Active: true}, "", transitionAction{}, true},
		{"role contradicts ownership", active, ParticipationFacts{Owner: true}, "", transitionAction{}, true},
		{"open and revoked", revoked, open, "", transitionAction{}, true},
		{"unbound transfer", active, ParticipationFacts{UnboundTransfer: true, Direct: true, Active: true}, "user", transitionAction{}, true},
		{"do not end later employment", active, ParticipationFacts{UnboundTransfer: true, Active: true, History: true, Period: "later"}, "user", transitionAction{}, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got, err := decideParticipation(tc.member, tc.facts, tc.published)
			if (err != nil) != tc.blocked || got != tc.want {
				t.Fatalf("got %+v, error %v", got, err)
			}
		})
	}
}

func TestInvitationNeedsPeriod(t *testing.T) {
	inv := TransitionInvitation{Email: "test@example.test", Role: "admin"}
	direct := ParticipationFacts{Pending: true, Direct: true, Email: inv.Email}
	if bind, err := invitationNeedsPeriod(inv, direct); err != nil || !bind {
		t.Fatal(bind, err)
	}
	transfer := ParticipationFacts{Pending: true, TransferTarget: true, Email: inv.Email}
	if bind, err := invitationNeedsPeriod(inv, transfer); err != nil || bind {
		t.Fatal(bind, err)
	}
	for _, change := range []func(*ParticipationFacts){
		func(f *ParticipationFacts) { f.Direct = false },
		func(f *ParticipationFacts) { f.TransferTarget = true },
		func(f *ParticipationFacts) { f.History = true },
		func(f *ParticipationFacts) { f.Email = "other@example.test" },
		func(f *ParticipationFacts) { f.Pending = false },
		func(f *ParticipationFacts) { f.UnboundTransfer = true },
	} {
		f := direct
		change(&f)
		if bind, err := invitationNeedsPeriod(inv, f); err == nil || bind {
			t.Errorf("accepted conflicting facts %+v", f)
		}
	}
}

func TestReviewBoundToOpenPeriod(t *testing.T) {
	changes := []DepartmentDifference{{Employee: "e", Period: "p", Department: "d", LegacyOnly: true}}
	const review = "88719b43a9206a60dc3da9d298252988b777bf5990997feaf532b71c777793e4"
	if checkDepartmentReview("t", changes, review) != nil {
		t.Fatal("valid review rejected")
	}
	if checkDepartmentReview("t", nil, review) != nil {
		t.Fatal("retry rejected")
	}
	if checkDepartmentReview("other", changes, review) == nil || checkDepartmentReview("t", changes, "") == nil {
		t.Fatal("missing or foreign review accepted")
	}
	changes[0].LegacyOnly = false
	if checkDepartmentReview("t", changes, review) == nil {
		t.Fatal("reversed difference accepted")
	}
	changes[0].LegacyOnly = true
	changes[0].Period = "new"
	if checkDepartmentReview("t", changes, review) == nil {
		t.Fatal("rehire accepted")
	}
}
