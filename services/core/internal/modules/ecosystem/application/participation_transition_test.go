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
