package application

import (
	"github.com/google/uuid"
	"neiroot/services/core/internal/modules/settings/domain"
	"testing"
)

func TestEffectiveRightsSources(t *testing.T) {
	id := uuid.NewString
	tenant, dept, job, child, other := id(), id(), id(), id(), id()
	path := func(d string) ([]string, error) {
		if d == child {
			return []string{dept, child}, nil
		}
		return []string{d}, nil
	}
	base := domain.AssignmentBasis{Enterprise: tenant, Department: dept, Assignment: id(), SourceKind: "department", Object: dept, Permission: "assign_branch"}
	position := base
	position.SourceKind, position.Object, position.Position = "position", job, job
	a := domain.AssignmentAccess{Enterprise: tenant, PeriodOpen: true, Role: domain.User}
	check := func(count, sources int) {
		t.Helper()
		rights, err := EffectiveRights(a, path)
		if err != nil || len(rights) != count {
			t.Fatalf("rights %v, err %v", rights, err)
		}
		n := 0
		for _, r := range rights {
			n += len(r.Sources)
			if r.Action == "assign_branch" && (r.Scope.DepartmentId == nil || r.Scope.DepartmentId.String() == child) {
				t.Fatal("incorrect branch", r)
			}
		}
		if n != sources {
			t.Fatalf("expected %d sources, got %v", sources, rights)
		}
	}
	a.Bases = []domain.AssignmentBasis{base, position}
	check(1, 2)
	a.Bases = a.Bases[1:]
	check(1, 1)
	sub, sibling := base, base
	sub.Department, sub.Object, sub.Assignment = child, child, id()
	sibling.Department, sibling.Object, sibling.Assignment = other, other, id()
	a.Bases = []domain.AssignmentBasis{sub, sibling, base}
	check(2, 3)
	position.Permission = "assign_enterprise"
	a.Bases = append(a.Bases, position)
	check(1, 4)
	a.Suspended = true
	check(0, 0)
	a.Owner = true
	check(5, 5)
}
