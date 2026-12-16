package application

import (
	"github.com/google/uuid"
	"neiroot/internal/contracts"
	"neiroot/services/core/internal/modules/settings/domain"
	"slices"
	"sort"
)

// EffectiveRights groups live bases under the widest covered scope. A narrower
// source keeps its own scope even when a role covers the entire enterprise.
func EffectiveRights(access domain.AssignmentAccess, path func(string) ([]string, error)) ([]contracts.WorkRight, error) {
	result := []contracts.WorkRight{}
	enterprise := contracts.WorkScope{EnterpriseId: uuid.MustParse(access.Enterprise)}
	departments := map[string]bool{}
	for _, b := range access.Bases {
		if b.Department != "" {
			departments[b.Department] = true
		}
	}
	paths := [][]string{}
	for id := range departments {
		p, err := path(id)
		if err != nil {
			return nil, err
		}
		paths = append(paths, p)
	}
	sort.Slice(paths, func(i, j int) bool { return slices.Compare(paths[i], paths[j]) < 0 })
	for _, action := range []string{"hire", "assign_enterprise", "dismiss", "edit_departments", "move_departments"} {
		// Visit broader scopes first. Sources already reported by a parent
		// must not be repeated for each of its children.
		byRoot := map[string]int{}
		seen := map[domain.AssignmentBasis]bool{}
		for _, ancestry := range append([][]string{nil}, paths...) {
			for _, b := range access.Sources(action, ancestry) {
				if seen[b] {
					continue
				}
				seen[b] = true
				scope := enterprise
				root := ""
				src := contracts.WorkSource{Kind: contracts.WorkSourceKind(b.SourceKind)}
				if b.Object != "" {
					object := uuid.MustParse(b.Object)
					assignment := uuid.MustParse(b.Assignment)
					src.ObjectId = &object
					src.AssignmentId = &assignment
					if b.Permission == "assign_branch" || b.Permission == "edit_departments" || b.Permission == "move_departments" {
						dep := uuid.MustParse(b.Department)
						scope.DepartmentId = &dep
						if _, global := byRoot[""]; !global {
							root = b.Department
							for _, ancestor := range ancestry {
								if _, ok := byRoot[ancestor]; ok {
									root = ancestor
									break
								}
								if ancestor == root {
									break
								}
							}
						}
					}
				}
				src.Scope = scope
				index, ok := byRoot[root]
				if !ok {
					index = len(result)
					byRoot[root] = index
					label := action
					if action == "assign_enterprise" && root != "" {
						label = "assign_branch"
					}
					result = append(result, contracts.WorkRight{Action: label, Scope: scope})
				}
				result[index].Sources = append(result[index].Sources, src)
			}
		}
	}
	return result, nil
}
