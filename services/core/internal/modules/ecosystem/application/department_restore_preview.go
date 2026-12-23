package application

import (
	"crypto/sha256"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"sort"

	"neiroot/internal/contracts"
	"neiroot/services/core/internal/modules/ecosystem/domain"
)

type RestoreBranchRow struct {
	Department, Parent, Name, Assignment, Employee, Period, Position, State string
	ArchivedPosition                                                        bool
}

type DepartmentRestorePreview struct {
	legacyLinks       bool
	DepartmentRestore contracts.DepartmentRestoreSummary `json:"departmentRestore"`
	Version           int64                              `json:"version"`
	AllowedActions    []string                           `json:"allowedActions"`
	Consequences      []string                           `json:"consequences"`
	BlockedReasons    []string                           `json:"blockedReasons,omitempty"`
	Warnings          []string                           `json:"warnings,omitempty"`
}

// PreviewDepartmentRestore expects the tenant-scoped branch in stable department/assignment order.
func PreviewDepartmentRestore(rows []RestoreBranchRow, owner bool, ownerEmployee string) DepartmentRestorePreview {
	preview := DepartmentRestorePreview{AllowedActions: []string{}}
	resume, clear := true, true
	assignments, removedPositions, merged, duplicates := 0, 0, 0, 0
	legacy := 0
	type group struct{ department, period string }
	withoutPosition := map[group]int{}
	for _, row := range rows {
		if row.State == "legacy" {
			legacy++
			continue
		}
		if row.Assignment == "" {
			continue
		}
		assignments++
		if row.Employee == ownerEmployee && row.Position != "" && !owner {
			clear = false
			if row.ArchivedPosition {
				resume = false
			}
		}
		if row.ArchivedPosition {
			removedPositions++
		}
		if row.Position == "" || row.ArchivedPosition {
			key := group{row.Department, row.Period}
			withoutPosition[key]++
			if withoutPosition[key] > 1 {
				duplicates++
			}
			if withoutPosition[key] == 2 {
				merged++
			}
		}
	}
	preview.DepartmentRestore = contracts.DepartmentRestoreSummary{Assignments: assignments, ArchivedPositions: removedPositions, RestoredAssignments: assignments - duplicates}
	if resume {
		preview.AllowedActions = append(preview.AllowedActions, "resume")
	} else {
		reason := "Вернуть владельца без архивной должности может только сам владелец."
		preview.DepartmentRestore.ResumeBlocked = &reason
		preview.BlockedReasons = append(preview.BlockedReasons, reason)
	}
	if clear {
		preview.AllowedActions = append(preview.AllowedActions, "clear")
	} else {
		reason := "Завершить назначение владельца на должность может только сам владелец."
		preview.DepartmentRestore.ClearBlocked = &reason
		preview.BlockedReasons = append(preview.BlockedReasons, reason)
	}
	mergeNote := ""
	if merged > 0 {
		mergeNote = fmt.Sprintf("\nУ сотрудника останется одно назначение без должности в каждом отделе, где у него их несколько. После объединения останется назначений без должности — %d.", merged)
	}
	preview.Consequences = []string{fmt.Sprintf("Назначений к восстановлению — %d\nИз них с архивной должностью — %d%s", assignments, removedPositions, mergeNote), fmt.Sprintf("Завершатся назначения сотрудников в этом отделе и его восстанавливаемых подотделах — %d.", assignments)}
	if legacy > 0 {
		preview.legacyLinks = true
		preview.AllowedActions = []string{}
		preview.Warnings = []string{fmt.Sprintf("Дополнительно в карточках сотрудников есть привязки к отделам по прежней модели — %d. Для них нет соответствующего назначения в открытом периоде работы. До переноса этих данных оба режима недоступны.", legacy)}
	}
	// A positive revision that JSON clients can represent exactly.
	payload, _ := json.Marshal(struct {
		Rows    []RestoreBranchRow
		Actions []string
	}{rows, preview.AllowedActions})
	digest := sha256.Sum256(payload)
	preview.Version = int64(binary.BigEndian.Uint64(digest[:8])>>12) + 1
	return preview
}

// Use the complete locked catalog for display. Assignment processing still
// reads only the branch being restored, excluding independently archived trees.
func restoreSubdepartments(c domain.Catalog, root domain.CatalogItem) []contracts.RestoreSubdepartment {
	children := make(map[string][]domain.CatalogItem)
	for _, d := range c.Departments {
		if d.BusinessID == root.BusinessID && d.ParentID != nil {
			children[*d.ParentID] = append(children[*d.ParentID], d)
		}
	}
	result := []contracts.RestoreSubdepartment{}
	seen := map[string]bool{root.ID: true}
	var visit func(string, []string, bool)
	visit = func(id string, path []string, archived bool) {
		items := children[id]
		sort.Slice(items, func(i, j int) bool {
			if items[i].Position == items[j].Position {
				return items[i].ID < items[j].ID
			}
			return items[i].Position < items[j].Position
		})
		for _, d := range items {
			if seen[d.ID] {
				continue
			}
			seen[d.ID] = true
			names := append(path[:len(path):len(path)], d.Name)
			remains := archived || d.Archived
			result = append(result, contracts.RestoreSubdepartment{Id: d.ID, Path: names, RemainsArchived: remains})
			visit(d.ID, names, remains)
		}
	}
	visit(root.ID, nil, false)
	return result
}
