package application

import (
	"cmp"
	"context"
	"slices"
	"strings"

	"neiroot/internal/contracts"
	"neiroot/services/core/internal/modules/ecosystem/domain"
)

type EmployeeDirectoryCardRef struct{ EnterpriseID, EmployeeID string }

type EmployeeDirectoryCard struct {
	ref        EmployeeDirectoryCardRef
	origin     EmployeeDirectoryCardRef
	subject    string
	enterprise contracts.EmployeeDirectoryEnterprise
	employee   Employee
}

func NewEmployeeDirectoryCard(employee domain.Employee, grant Grant, enterprise contracts.EmployeeDirectoryEnterprise, origin EmployeeDirectoryCardRef) EmployeeDirectoryCard {
	return EmployeeDirectoryCard{
		ref:    EmployeeDirectoryCardRef{EnterpriseID: employee.TenantID, EmployeeID: employee.ID},
		origin: origin, subject: grant.Subject, enterprise: enterprise, employee: dto(employee, grant),
	}
}

type directoryIdentity struct {
	subject string
	card    EmployeeDirectoryCardRef
}

func (card EmployeeDirectoryCard) identity(cards map[EmployeeDirectoryCardRef]EmployeeDirectoryCard) directoryIdentity {
	first := card.ref
	for depth := 0; depth <= len(cards); depth++ {
		if card.subject != "" {
			return directoryIdentity{subject: card.subject}
		}
		if card.origin == (EmployeeDirectoryCardRef{}) {
			return directoryIdentity{card: card.ref}
		}
		source, found := cards[card.origin]
		if !found {
			return directoryIdentity{card: card.origin}
		}
		card = source
	}
	return directoryIdentity{card: first}
}

// EmployeeDirectory groups authorized work cards before applying search and pagination.
func EmployeeDirectory(cards []EmployeeDirectoryCard, search string, limit, offset int) contracts.EmployeeDirectoryPage {
	byRef := make(map[EmployeeDirectoryCardRef]EmployeeDirectoryCard, len(cards))
	for _, card := range cards {
		byRef[card.ref] = card
	}
	slices.SortFunc(cards, func(a, b EmployeeDirectoryCard) int {
		return cmp.Or(b.employee.CreatedAt.Compare(a.employee.CreatedAt), cmp.Compare(b.ref.EmployeeID, a.ref.EmployeeID), cmp.Compare(b.ref.EnterpriseID, a.ref.EnterpriseID))
	})

	type entry struct {
		row     contracts.EmployeeDirectoryEntry
		matches bool
	}
	search = strings.ToLower(strings.TrimSpace(search))
	indices := make(map[directoryIdentity]int, len(cards))
	entries := make([]entry, 0, len(cards))
	for _, card := range cards {
		key := card.identity(byRef)
		index, found := indices[key]
		if !found {
			index = len(entries)
			indices[key] = index
			entries = append(entries, entry{})
		}
		item := &entries[index]
		// Keep the newest placement in the list and use the oldest visible card for the link.
		item.row.Employee = card.employee
		item.row.CardEnterpriseId = card.enterprise.Id
		if !slices.ContainsFunc(item.row.Enterprises, func(e contracts.EmployeeDirectoryEnterprise) bool { return e.Id == card.enterprise.Id }) {
			item.row.Enterprises = append(item.row.Enterprises, card.enterprise)
		}
		item.matches = item.matches || strings.Contains(strings.ToLower(card.employee.FullName), search) ||
			strings.Contains(strings.ToLower(card.employee.Email), search) || strings.Contains(card.employee.Phone, search)
	}

	page := contracts.EmployeeDirectoryPage{Items: []contracts.EmployeeDirectoryEntry{}}
	for _, item := range entries {
		if !item.matches {
			continue
		}
		if page.Total >= offset && len(page.Items) < limit {
			slices.SortFunc(item.row.Enterprises, func(a, b contracts.EmployeeDirectoryEnterprise) int {
				return cmp.Or(cmp.Compare(a.Name, b.Name), cmp.Compare(a.Id.String(), b.Id.String()))
			})
			page.Items = append(page.Items, item.row)
		}
		page.Total++
	}
	return page
}

// Attach photos only for authorized cards on the requested page.
func (lookup PhotoLookup) AttachDirectory(ctx context.Context, cards []EmployeeDirectoryCard, page contracts.EmployeeDirectoryPage) error {
	byRef := make(map[EmployeeDirectoryCardRef]string, len(cards))
	for _, card := range cards {
		byRef[card.ref] = card.subject
	}
	var employees []*Employee
	var subjects []string
	for i := range page.Items {
		row := &page.Items[i]
		employees = append(employees, &row.Employee)
		subjects = append(subjects, byRef[EmployeeDirectoryCardRef{row.CardEnterpriseId.String(), row.Employee.ID}])
	}
	return lookup.attach(ctx, employees, subjects)
}
