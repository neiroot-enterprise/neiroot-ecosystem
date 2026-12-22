package application

import (
	"cmp"
	"context"
	"github.com/google/uuid"
	"slices"
	"strings"

	"neiroot/internal/contracts"
	"neiroot/services/core/internal/modules/ecosystem/domain"
)

type EmployeeDirectoryCardRef struct{ EnterpriseID, EmployeeID string }

type EmployeeDirectoryCard struct {
	visibleLocalPhone, visibleLocalEmail string
	ref                                  EmployeeDirectoryCardRef
	origin                               EmployeeDirectoryCardRef
	subject                              string
	photoSubject                         string
	enterprise                           contracts.EmployeeDirectoryEnterprise
	employee                             Employee
	Place                                contracts.WorkPlace
	History                              []contracts.WorkAssignment
}

func NewEmployeeDirectoryCard(employee domain.Employee, grant Grant, enterprise contracts.EmployeeDirectoryEnterprise, origin EmployeeDirectoryCardRef) EmployeeDirectoryCard {
	var photoSubject string
	if !grant.Revoked {
		photoSubject = grant.Subject
	}
	return EmployeeDirectoryCard{photoSubject: photoSubject,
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

// DirectoryRow retains the local link for clients transitioning to WorkCard.
// Only fields already visible at that workplace may be projected into it.
type DirectoryRow struct {
	contracts.WorkCard
	Employee    Employee
	Enterprises []contracts.EmployeeDirectoryEnterprise
}
type DirectoryPage struct {
	Items                               []DirectoryRow
	Total, CategoryTotal, Limit, Offset int
}

func (c *EmployeeDirectoryCard) Project(profile ProfileSettings, self, dismissed, canHire, canManage, suspended bool, placements, history []contracts.WorkAssignment) {
	e := &c.employee
	c.visibleLocalPhone, c.visibleLocalEmail = "", ""
	id := uuid.MustParse(e.ID)
	place := contracts.WorkPlace{EnterpriseId: c.enterprise.Id, EmployeeId: id, Name: c.enterprise.Name, AllowedActions: []string{}}
	if profile.NameConfirmed {
		p := profile.Profile
		e.FullName = p.FullName
		e.FirstName = *p.FirstName
		e.LastName = *p.LastName
		e.MiddleName = *p.MiddleName
	}
	if dismissed {
		c.photoSubject = ""
		status := contracts.WorkDisplayStatusDismissed
		place.DisplayStatus = &status
		e.Phone = ""
		e.Email = ""
		e.AccessState = ""
		e.InvitationState = ""
		e.Role = ""
		c.History = history
	} else {
		contacts := profile.VisibleContacts(place.EnterpriseId, id, e.Phone, e.Email, self)
		place.Contacts = &contacts
		// Additional profile contacts are hints, not local uniqueness constraints.
		for _, v := range contacts {
			if v.Kind == "phone" && phoneSearch(v.Value) == phoneSearch(e.Phone) {
				c.visibleLocalPhone = phoneSearch(e.Phone)
			}
			if v.Kind == "email" && strings.EqualFold(v.Value, e.Email) {
				c.visibleLocalEmail = e.Email
			}
		}
		e.Phone = ""
		e.Email = ""
		for _, v := range contacts {
			if v.Kind == "phone" && e.Phone == "" {
				e.Phone = v.Value
			}
			if v.Kind == "email" && e.Email == "" {
				e.Email = v.Value
			}
		}
		if placements == nil {
			placements = []contracts.WorkAssignment{}
		}
		place.Assignments = &placements
		if canManage || self {
			place.Role = &e.Role
		} else {
			e.Role = ""
		}
		if canHire {
			connected := e.AccessState == "active"
			place.Connected = &connected
			status := contracts.WorkDisplayStatusPending
			switch {
			case suspended:
				status = "suspended"
			case connected:
				status = "connected"
			case e.AccessState == "error":
				status = "error"
			case e.InvitationState == "expired" || e.InvitationState == "revoked" || e.InvitationState == "declined":
				status = contracts.WorkDisplayStatus(e.InvitationState)
			}
			place.DisplayStatus = &status
			place.WorkAccessSuspended = &suspended
			if e.InvitationState != "" {
				place.InvitationState = &e.InvitationState
			}
		} else {
			e.AccessState = ""
			e.InvitationState = ""
		}
	}
	c.Place = place
}

func (c EmployeeDirectoryCard) Ref() EmployeeDirectoryCardRef { return c.ref }

func Directory(cards []EmployeeDirectoryCard, filter DirectoryFilter, limit, offset int, link EmployeeDirectoryCardRef) DirectoryPage {
	page := DirectoryPage{Limit: limit, Offset: offset, Items: []DirectoryRow{}}
	byRef := make(map[EmployeeDirectoryCardRef]EmployeeDirectoryCard, len(cards))
	for _, c := range cards {
		byRef[c.ref] = c
	}
	slices.SortFunc(cards, func(a, b EmployeeDirectoryCard) int {
		return cmp.Or(b.employee.CreatedAt.Compare(a.employee.CreatedAt), cmp.Compare(b.ref.EmployeeID, a.ref.EmployeeID), cmp.Compare(b.ref.EnterpriseID, a.ref.EnterpriseID))
	})
	type entry struct {
		row             DirectoryRow
		matches, linked bool
	}
	indices := map[directoryIdentity]int{}
	entries := []entry{}
	for _, c := range cards {
		dismissed := c.Place.DisplayStatus != nil && *c.Place.DisplayStatus == "dismissed"
		if (dismissed && filter.Status != "dismissed" && filter.Status != "all") || (!dismissed && filter.Status == "dismissed") {
			continue
		}
		key := c.identity(byRef)
		i, ok := indices[key]
		if !ok {
			i = len(entries)
			indices[key] = i
			entries = append(entries, entry{})
		}
		item := &entries[i]
		row := &item.row
		if !item.linked || link == c.ref {
			row.Employee = c.employee
			row.CardEnterpriseId = &c.enterprise.Id
			row.CardEmployeeId = &c.Place.EmployeeId
			row.Profile = contracts.WorkProfile{FullName: c.employee.FullName, FirstName: &c.employee.FirstName, LastName: &c.employee.LastName, MiddleName: &c.employee.MiddleName}
		}
		item.linked = item.linked || link == c.ref
		row.Places = append(row.Places, c.Place)
		if !slices.ContainsFunc(row.Enterprises, func(e contracts.EmployeeDirectoryEnterprise) bool { return e.Id == c.enterprise.Id }) {
			row.Enterprises = append(row.Enterprises, c.enterprise)
		}
		item.matches = item.matches || filter.Matches(c.employee.FullName, c.Place, c.History)
	}
	page.CategoryTotal = len(entries)
	for _, item := range entries {
		if !item.matches || link.EmployeeID != "" && !item.linked {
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
func (lookup PhotoLookup) AttachDirectory(ctx context.Context, cards []EmployeeDirectoryCard, page DirectoryPage) error {
	byRef := make(map[EmployeeDirectoryCardRef]string, len(cards))
	for _, card := range cards {
		byRef[card.ref] = card.photoSubject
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

// LinkInvitedCards uses explicit delivery membership, never matching by contact.
// A pending row may follow a visible confirmed member, never the reverse.
func LinkInvitedCards(cards []EmployeeDirectoryCard, groups map[string]string) {
	anchors := map[string]EmployeeDirectoryCard{}
	conflicts := map[string]bool{}
	for _, c := range cards {
		if c.Place.Period == nil {
			continue
		}
		id := groups[c.Place.Period.Id.String()]
		if id == "" {
			continue
		}
		a, ok := anchors[id]
		if ok && a.subject != "" && c.subject != "" && a.subject != c.subject {
			conflicts[id] = true
		}
		if !ok || (a.subject == "" && c.subject != "") {
			anchors[id] = c
		}
	}
	for i := range cards {
		c := &cards[i]
		if c.subject != "" || c.Place.Period == nil {
			continue
		}
		id := groups[c.Place.Period.Id.String()]
		if a, ok := anchors[id]; ok && !conflicts[id] && a.ref != c.ref {
			c.origin = a.ref
		}
	}
}
