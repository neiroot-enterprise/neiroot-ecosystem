package domain

import "testing"

func TestManualAccessActions(t *testing.T) {
	for state, want := range map[Restrictions]string{
		{}: "suspend", {Manual: true}: "resume", {Automatic: true}: "", {Manual: true, Automatic: true}: "resume",
	} {
		if state.Action() != want {
			t.Errorf("%+v: got %q, want %q", state, state.Action(), want)
		}
	}
	if CanControlAccess(false, true, false, false, Admin) || CanControlAccess(true, true, true, false, User) || CanControlAccess(true, true, false, true, Admin) {
		t.Fatal("cannot manage a peer administrator, oneself or an owner")
	}
}
