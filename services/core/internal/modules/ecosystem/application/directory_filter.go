package application

import (
	"slices"
	"strings"
	"unicode"

	"github.com/google/uuid"
	"neiroot/internal/contracts"
)

type DirectoryFilter struct {
	Department, Position, Search string
	Status                       contracts.WorkFilter
}

func phoneSearch(s string) string {
	return strings.Map(func(r rune) rune {
		if unicode.IsSpace(r) || r == '(' || r == ')' || r == '-' {
			return -1
		}
		return r
	}, s)
}

func matchesPhone(value, search string) bool {
	query := phoneSearch(search)
	return query != "" && strings.Contains(phoneSearch(value), query)
}

// Matches evaluates one authorized workplace at a time. Historical placements
// are supplied only for former employees whose history the caller may see.
func (f DirectoryFilter) Matches(name string, place contracts.WorkPlace, history []contracts.WorkAssignment) bool {
	status := contracts.WorkDisplayStatus("")
	if place.DisplayStatus != nil {
		status = *place.DisplayStatus
	}
	switch f.Status {
	case "all":
	case "", "working":
		if status == "dismissed" {
			return false
		}
	default:
		if string(status) != string(f.Status) {
			return false
		}
	}
	if f.Department != "" || f.Position != "" {
		matched := false
		var placements []contracts.WorkAssignment
		if status == "dismissed" {
			placements = history
		} else if place.Assignments != nil {
			placements = *place.Assignments
		}
		for _, a := range placements {
			if status != "dismissed" && a.State != "active" {
				continue
			}
			if f.Department != "" && (a.Department == nil || a.Department.Id.String() != f.Department) {
				continue
			}
			if f.Position != "" && (a.Position == nil || a.Position.Id.String() != f.Position) {
				continue
			}
			matched = true
			break
		}
		if !matched {
			return false
		}
	}
	search := strings.ToLower(strings.TrimSpace(f.Search))
	if strings.Contains(strings.ToLower(name), search) {
		return true
	}
	if status == "dismissed" || place.Contacts == nil {
		return false
	}
	for _, contact := range *place.Contacts {
		if contact.Kind == "phone" && matchesPhone(contact.Value, search) || contact.Kind == "email" && strings.Contains(strings.ToLower(contact.Value), search) {
			return true
		}
	}
	return false
}

// MatchContacts considers only contact projections authorized for this reader.
// Group before disambiguating: two jobs of one account are one match.
func MatchContacts(cards []EmployeeDirectoryCard, query contracts.WorkMatchQuery) contracts.WorkMatch {
	result := contracts.WorkMatch{State: "none"}
	page := Directory(cards, DirectoryFilter{}, len(cards), 0, EmployeeDirectoryCardRef{})
	for _, row := range page.Items {
		var basis []string
		var matched *contracts.WorkPlace
		for i := range row.Places {
			place := &row.Places[i]
			if place.Contacts == nil {
				continue
			}
			for _, c := range *place.Contacts {
				if (query.Phone != nil && c.Kind == "phone" && phoneSearch(*query.Phone) == phoneSearch(c.Value)) || (query.Email != nil && c.Kind == "email" && strings.EqualFold(strings.TrimSpace(*query.Email), c.Value)) {
					if !slices.Contains(basis, string(c.Kind)) {
						basis = append(basis, string(c.Kind))
					}
					if matched == nil {
						matched = place
					}
				}
			}
		}
		if matched == nil {
			continue
		}
		if result.State == "single" {
			return contracts.WorkMatch{State: "ambiguous"}
		}
		row.CardEnterpriseId = &matched.EnterpriseId
		row.CardEmployeeId = &matched.EmployeeId
		actions := []string{"open"}
		result = contracts.WorkMatch{State: "single", Basis: &basis, Card: &row.WorkCard, AllowedActions: &actions}
	}
	if result.State == "single" {
		var conflicts []uuid.UUID
		for _, c := range cards {
			phone := query.Phone != nil && c.visibleLocalPhone != "" && phoneSearch(*query.Phone) == c.visibleLocalPhone
			email := query.Email != nil && c.visibleLocalEmail != "" && strings.EqualFold(strings.TrimSpace(*query.Email), c.visibleLocalEmail)
			if (phone || email) && slices.ContainsFunc(result.Card.Places, func(p contracts.WorkPlace) bool {
				return p.EnterpriseId == c.Place.EnterpriseId && p.EmployeeId == c.Place.EmployeeId
			}) {
				conflicts = append(conflicts, c.Place.EnterpriseId)
			}
		}
		if len(conflicts) > 0 {
			result.ConflictingEnterpriseIds = &conflicts
		}
	}
	return result
}

// Compatible only compares objects in the caller's visible catalogs. An
// unknown identifier cannot reveal whether another enterprise contains it.
func (f DirectoryFilter) Compatible(options contracts.WorkFilterOptions) bool {
	if f.Department == "" || f.Position == "" {
		return true
	}
	departments := map[string]bool{}
	for _, d := range options.Departments {
		if d.Id.String() == f.Department {
			departments[d.EnterpriseId.String()] = true
		}
	}
	if len(departments) == 0 {
		return true
	}
	found := false
	for _, p := range options.Positions {
		if p.Id.String() != f.Position {
			continue
		}
		if departments[p.EnterpriseId.String()] {
			return true
		}
		found = true
	}
	return !found
}
