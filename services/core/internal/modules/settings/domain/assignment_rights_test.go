package domain

import "testing"

func TestIndependentAssignmentSources(t *testing.T) {
	global := AssignmentBasis{Enterprise: "A", Assignment: "first", Position: "hr", SourceKind: "position", Object: "hr", Permission: "assign_enterprise"}
	local := AssignmentBasis{Enterprise: "A", Assignment: "second", Department: "sales", SourceKind: "department", Object: "sales", Permission: "assign_branch"}
	withoutDepartment := global
	withoutDepartment.Permission = "assign_branch"
	for _, tc := range []struct {
		name, enterprise string
		path             []string
		bases            []AssignmentBasis
		want             int
	}{
		{"both", "A", []string{"sales", "retail"}, []AssignmentBasis{global, local}, 2},
		{"after partial withdrawal", "A", []string{"sales", "retail"}, []AssignmentBasis{local}, 1},
		{"other branch", "A", []string{"purchasing"}, []AssignmentBasis{local}, 0},
		{"other enterprise", "B", []string{"sales"}, []AssignmentBasis{global, local}, 0},
		{"unassigned position", "A", nil, []AssignmentBasis{global, local}, 1},
		{"branch cannot borrow another placement", "A", []string{"sales"}, []AssignmentBasis{withoutDepartment}, 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if got := (AssignmentAccess{Enterprise: tc.enterprise, PeriodOpen: true, Role: User, Bases: tc.bases}).Sources("assign_enterprise", tc.path); len(got) != tc.want {
				t.Fatalf("sources %v, want %d", got, tc.want)
			}
		})
	}
}

func TestIndependentOwnershipAndPeriodRole(t *testing.T) {
	a := AssignmentAccess{Enterprise: "A", Owner: true, PeriodOpen: true, Role: Admin}
	if len(a.Sources("assign_enterprise", nil)) != 2 {
		t.Fatal("missing ownership or administrator role")
	}
	a.Suspended = true
	if got := a.Sources("assign_enterprise", nil); len(got) != 1 || got[0].SourceKind != "ownership" {
		t.Fatal(got)
	}
	a.Owner = false
	if got := a.Sources("assign_enterprise", nil); len(got) != 0 {
		t.Fatal(got)
	}
	a.PeriodOpen = false
	a.Suspended = false
	if got := a.Sources("assign_enterprise", nil); len(got) != 0 {
		t.Fatal(got)
	}
}

func TestUnconnectedPartnerSourceCannotGrantAccess(t *testing.T) {
	placement := AssignmentBasis{Enterprise: "A", Assignment: "one", Position: "hr", Object: "hr", SourceKind: "position", Permission: "dismiss"}
	partner := placement
	partner.SourceKind = "partner"
	a := AssignmentAccess{Enterprise: "A", PeriodOpen: true, Role: User, Bases: []AssignmentBasis{placement, partner}}
	if got := a.Sources("dismiss", nil); len(got) != 1 || got[0] != placement {
		t.Fatalf("expected only the verified position, got %v", got)
	}
	a.Bases = []AssignmentBasis{partner}
	if got := a.Sources("dismiss", nil); len(got) != 0 {
		t.Fatalf("partner label survived removal of the last work grant: %v", got)
	}
	a.PeriodOpen = false
	a.Owner = true
	if got := a.Sources("dismiss", nil); len(got) != 1 || got[0].SourceKind != "ownership" {
		t.Fatalf("expected only ownership after employment ended, got %v", got)
	}
}

func TestLocalStructurePermissionRequiresSamePlacementDepartment(t *testing.T) {
	for _, action := range []string{"edit_departments", "move_departments"} {
		a := AssignmentAccess{Enterprise: "A", Role: User, PeriodOpen: true, Bases: []AssignmentBasis{{Enterprise: "A", Assignment: "one", Position: "leader", SourceKind: "position", Object: "leader", Permission: action}}}
		if len(a.Sources(action, []string{"sales"})) != 0 {
			t.Fatal("unbound position gained a branch", action)
		}
		a.Bases[0].Department = "sales"
		if len(a.Sources(action, []string{"sales", "retail"})) != 1 || len(a.Sources(action, nil)) != 0 || len(a.Sources(action, []string{"other"})) != 0 {
			t.Fatal("incorrect branch", action)
		}
	}
}

func TestMoveWithinGrantedBranch(t *testing.T) {
	a := AssignmentAccess{Enterprise: "A", Role: User, PeriodOpen: true, Bases: []AssignmentBasis{{Enterprise: "A", Assignment: "one", Department: "sales", Object: "sales", SourceKind: "department", Permission: "move_departments"}}}
	source := []string{"sales", "retail", "group"}
	if !a.CanMoveDepartment(source, []string{"sales", "wholesale"}) || !a.CanMoveDepartment(source, source[:2]) {
		t.Fatal("expected move and reorder within sales")
	}
	for _, p := range [][]string{nil, {"finance"}} {
		if a.CanMoveDepartment(source, p) || a.CanMoveDepartment([]string{"finance", "group"}, source[:2]) {
			t.Fatal("move crossed scope")
		}
	}
	a.Bases = append(a.Bases, AssignmentBasis{Enterprise: "A", Assignment: "two", Department: "wholesale", Object: "wholesale", SourceKind: "department", Permission: "assign_branch"})
	if a.CanMoveDepartment(source, []string{"sales", "wholesale"}) {
		t.Fatal("move would extend staffing access")
	}
}
