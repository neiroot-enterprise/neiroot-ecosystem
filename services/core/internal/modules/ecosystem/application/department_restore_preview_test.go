package application

import (
	"slices"
	"strings"
	"testing"
)

func TestPreviewVersionsLegacyMembershipWithoutInventingAnAssignment(t *testing.T) {
	empty := RestoreBranchRow{Department: "sales"}
	before := PreviewDepartmentRestore([]RestoreBranchRow{empty}, true, "")
	legacy := empty
	legacy.Employee, legacy.State = "employee", "legacy"
	after := PreviewDepartmentRestore([]RestoreBranchRow{legacy}, true, "")
	if before.Version == after.Version || len(after.Warnings) != 1 {
		t.Fatalf("legacy membership missing from preview: %+v", after)
	}
	if !slices.Equal(before.Consequences, after.Consequences) {
		t.Fatal("legacy membership counted as an assignment in an open period")
	}
}

func TestPreviewProtectsOriginalOwnerPositionsBeforeMerge(t *testing.T) {
	first := RestoreBranchRow{Department: "sales", Period: "current", Employee: "owner", Assignment: "a", Position: "job1", ArchivedPosition: true}
	second := first
	second.Assignment, second.Position = "b", "job2"
	plain := first
	plain.Assignment, plain.Position, plain.ArchivedPosition = "c", "", false
	for _, rows := range [][]RestoreBranchRow{{first, second}, {first, second, plain}} {
		admin := PreviewDepartmentRestore(rows, false, "owner")
		summary := admin.DepartmentRestore
		if summary.Assignments != len(rows) || summary.RestoredAssignments != 1 || summary.ArchivedPositions != 2 || summary.ResumeBlocked == nil || summary.ClearBlocked == nil {
			t.Fatalf("incorrect merge or restrictions: %+v", summary)
		}
		if len(admin.AllowedActions) != 0 || !strings.Contains(admin.Consequences[0], "После объединения останется назначений без должности — 1") {
			t.Fatalf("unexpected administrator preview: %+v", admin)
		}
		owner := PreviewDepartmentRestore(rows, true, "owner")
		if !slices.Equal(owner.AllowedActions, []string{"resume", "clear"}) {
			t.Fatalf("unexpected owner preview: %+v", owner)
		}
	}
}

func TestRestoreMergesPositionsOnlyWithinTheirPeriodAndDepartment(t *testing.T) {
	rows := []RestoreBranchRow{
		{Department: "a", Period: "first", Assignment: "old", Position: "archived", ArchivedPosition: true},
		{Department: "a", Period: "first", Assignment: "plain", State: "suspended"},
		{Department: "a", Period: "second", Assignment: "p1", Position: "archived", ArchivedPosition: true},
		{Department: "a", Period: "second", Assignment: "p2", Position: "archived2", ArchivedPosition: true},
		{Department: "b", Period: "second", Assignment: "keep", Position: "current", State: "active"},
	}
	plan := PlanRestoredAssignments(rows, "resume")
	if len(plan.New) != 1 || plan.New[0].Period != "second" || plan.New[0].Department != "a" || plan.New[0].ID == "" {
		t.Fatalf("unexpected successors: %+v", plan)
	}
	want := []EndedPlacement{{"old", "plain"}, {"p1", plan.New[0].ID}, {"p2", plan.New[0].ID}}
	if !slices.Equal(plan.End, want) || !slices.Equal(plan.Resume, []string{"plain"}) {
		t.Fatalf("unexpected changes: %+v", plan)
	}
	clear := PlanRestoredAssignments(rows, "clear")
	if len(clear.End) != len(rows) || len(clear.Resume)+len(clear.New) != 0 || !clear.ClearMemberships {
		t.Fatalf("unexpected clear: %+v", clear)
	}
}

func TestConfirmRefusesLegacyBranchForBothModes(t *testing.T) {
	p := PreviewDepartmentRestore([]RestoreBranchRow{{Department: "sales", State: "legacy"}}, true, "")
	for _, mode := range []string{"resume", "clear"} {
		if len(p.AllowedActions) != 0 || p.CheckChoice(RestoreChoice{Mode: mode, Version: p.Version}) == nil {
			t.Fatalf("allowed %s for a legacy branch", mode)
		}
	}
}

func TestDepartmentSummaryMatchesRestoredBranch(t *testing.T) {
	rows := []RestoreBranchRow{
		{Department: "a", Period: "1", Employee: "owner", Position: "job", Assignment: "1", State: "suspended"},
		{Department: "a", Period: "2", Employee: "worker", Position: "old", Assignment: "2", State: "suspended", ArchivedPosition: true},
		{Department: "b", Period: "2", Employee: "worker", Position: "old", Assignment: "3", State: "suspended", ArchivedPosition: true},
	}
	p := PreviewDepartmentRestore(rows, false, "owner")
	s := p.DepartmentRestore
	if s.ResumeBlocked != nil || s.ClearBlocked == nil || s.Assignments != 3 || s.ArchivedPositions != 2 || s.RestoredAssignments != 3 || !slices.Equal(p.AllowedActions, []string{"resume"}) {
		t.Fatalf("unexpected summary: %+v", p)
	}
}
