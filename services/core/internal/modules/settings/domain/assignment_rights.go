package domain

import "slices"

// AssignmentBasis describes one permission on one active placement of the
// employee. The caller supplies only facts from the open, unrestricted period.
type AssignmentBasis struct {
	Enterprise, Assignment, Department, Position string
	SourceKind, Object, Permission               string
}

// AssignmentAccess is evaluated from one enterprise's server-side facts.
// Ownership is independent of the employee's work period.
type AssignmentAccess struct {
	Enterprise string
	Owner      bool
	PeriodOpen bool
	Suspended  bool
	Role       Role
	Bases      []AssignmentBasis
}

// Sources identifies grounds for an action at a server-resolved target path.
// For structure changes the path ends at the parent, including for rename.
// A move requires separate checks on the old and new parent.
// Checks protecting the recipient and restricting delegation follow this check.
func (a AssignmentAccess) Sources(action string, departmentPath []string) []AssignmentBasis {
	switch action {
	case "assign_enterprise", "edit_departments", "move_departments", "hire", "dismiss":
	default:
		return nil
	}
	if a.Enterprise == "" {
		return nil
	}
	sources := a.independentSources(action)
	if !a.PeriodOpen || a.Suspended || !a.Role.Assignable() {
		return sources
	}
	if a.Role == Admin {
		sources = append(sources, AssignmentBasis{Enterprise: a.Enterprise, SourceKind: "role", Permission: action})
	}
	return append(sources, assignmentSources(a.Enterprise, action, departmentPath, a.Bases)...)
}

// Independent grants survive the end of employment and individual work
// restrictions (D78). Only ownership is connected. Future partner grants
// require a verified revision for this action and scope, never a placement.
func (a AssignmentAccess) independentSources(action string) []AssignmentBasis {
	if !a.Owner {
		return nil
	}
	return []AssignmentBasis{{Enterprise: a.Enterprise, SourceKind: "ownership", Permission: action}}
}

// assignmentSources returns every live basis covering the requested assignment.
// departmentPath is the target's current ancestry including the department
// itself. An empty path denotes a position assigned without a department.
func assignmentSources(enterprise, action string, departmentPath []string, bases []AssignmentBasis) []AssignmentBasis {
	var sources []AssignmentBasis
	for _, basis := range bases {
		if enterprise == "" || basis.Enterprise != enterprise || basis.Assignment == "" || basis.Object == "" {
			continue
		}
		switch basis.SourceKind {
		case "department":
			if basis.Object != basis.Department {
				continue
			}
		case "position":
			if basis.Object != basis.Position {
				continue
			}
		default:
			continue
		}
		if basis.Permission != action && !(action == "assign_enterprise" && basis.Permission == "assign_branch") {
			continue
		}
		switch basis.Permission {
		case "assign_enterprise", "hire", "dismiss":
			sources = append(sources, basis)
		case "assign_branch", "edit_departments", "move_departments":
			if basis.Department != "" && slices.Contains(departmentPath, basis.Department) {
				sources = append(sources, basis)
			}
		}
	}
	return sources
}

// source ends at the department being moved. destination ends at the new parent.
func (a AssignmentAccess) CanMoveDepartment(source, destination []string) bool {
	if len(source) == 0 {
		return false
	}
	parent := source[:len(source)-1]
	covered := false
	for _, grant := range a.Sources("move_departments", parent) {
		if grant.SourceKind == "ownership" || grant.SourceKind == "role" || slices.Contains(destination, grant.Department) {
			covered = true
			break
		}
	}
	if !covered {
		return false
	}
	// A reparenting can bring an entire subtree into the actor's staffing or
	// editing scope. Compare the same objects before and after the move.
	newPath := append(slices.Clone(destination), source[len(source)-1])
	for _, action := range []string{"assign_enterprise", "edit_departments"} {
		if len(a.Sources(action, source)) == 0 && len(a.Sources(action, newPath)) != 0 {
			return false
		}
	}
	return len(a.Sources("edit_departments", parent)) != 0 || len(a.Sources("edit_departments", destination)) == 0
}

// DismissalTarget is evaluated after checking the actor's current dismiss permission.
type DismissalTarget struct {
	Subject          string
	Role, PeriodRole Role
}

func (t DismissalTarget) Permitted(actor string, actorOwner, targetOwner bool) bool {
	return !targetOwner && t.Subject != actor && (actorOwner || t.Role != Admin && t.PeriodRole != Admin)
}
