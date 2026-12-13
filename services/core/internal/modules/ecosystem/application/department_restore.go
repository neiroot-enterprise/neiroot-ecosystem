package application

import (
	"neiroot/internal/platform"
	"slices"
)

func (p DepartmentRestorePreview) CheckChoice(choice RestoreChoice) error {
	if p.legacyLinks {
		return catalogError(409, "legacy_assignments", "В ветви есть назначения прежней модели. Восстановление станет доступно после перехода данных.")
	}
	if !slices.Contains(p.AllowedActions, choice.Mode) {
		return catalogError(403, "owner_assignment_protected", "Выбранный режим затрагивает должность владельца.")
	}
	if choice.Version != p.Version {
		return catalogError(409, "stale_preview", "Условия восстановления изменились. Обновите предварительный просмотр.")
	}
	return nil
}

type RestoreSuccessor struct{ ID, Period, Department string }
type EndedPlacement struct{ ID, Successor string }
type RestoredAssignments struct {
	New              []RestoreSuccessor
	End              []EndedPlacement
	Resume           []string
	ClearMemberships bool
}

// Preserve each original row. Only a positionless successor may absorb placements.
func PlanRestoredAssignments(rows []RestoreBranchRow, mode string) RestoredAssignments {
	plan := RestoredAssignments{ClearMemberships: mode == "clear"}
	type group struct{ period, department string }
	keep := map[group]string{}
	for _, r := range rows {
		if r.Assignment != "" && r.Position == "" {
			g := group{r.Period, r.Department}
			if keep[g] == "" || r.State == "active" {
				keep[g] = r.Assignment
			}
		}
	}
	for _, r := range rows {
		if r.Assignment == "" {
			continue
		}
		if plan.ClearMemberships {
			plan.End = append(plan.End, EndedPlacement{ID: r.Assignment})
			continue
		}
		g := group{r.Period, r.Department}
		if r.ArchivedPosition || (r.Position == "" && keep[g] != r.Assignment) {
			if keep[g] == "" {
				keep[g] = platform.UUID()
				plan.New = append(plan.New, RestoreSuccessor{keep[g], r.Period, r.Department})
			}
			plan.End = append(plan.End, EndedPlacement{r.Assignment, keep[g]})
		} else if r.State == "suspended" {
			plan.Resume = append(plan.Resume, r.Assignment)
		}
	}
	return plan
}
