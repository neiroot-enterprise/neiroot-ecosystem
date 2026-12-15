package application

import (
	"testing"

	"github.com/google/uuid"
	"neiroot/internal/contracts"
)

func TestDirectoryVisibilityAndPlacement(t *testing.T) {
	department, position := &contracts.WorkOption{Id: uuid.New()}, &contracts.WorkOption{Id: uuid.New()}
	placements := []contracts.WorkAssignment{{State: "active", Department: department}, {State: "active", Position: position}}
	contacts := []contracts.WorkContact{{Kind: "phone", Value: "+7 (900) 12-34"}, {Kind: "email", Value: "Name@EXAMPLE.test"}}
	place := contracts.WorkPlace{Assignments: &placements, Contacts: &contacts}
	f := DirectoryFilter{Department: department.Id.String(), Position: position.Id.String()}
	if f.Matches("Анна", place, nil) {
		t.Fatal("combined separate assignments")
	}
	placements[0].Position = position
	for _, query := range []string{"аНн", "NAME@example", "900-12 (34)"} {
		f.Search = query
		if !f.Matches("Анна", place, nil) {
			t.Fatal(query)
		}
	}
	place.Contacts = nil
	if f.Matches("Анна", place, nil) {
		t.Fatal("hidden phone matched")
	}
	f.Search = ""
	placements[0].State = "ended"
	if f.Matches("Анна", place, placements) {
		t.Fatal("ended placement matched current work")
	}
	status := contracts.WorkDisplayStatusDismissed
	place.DisplayStatus = &status
	f.Status = "all"
	if f.Matches("Анна", place, nil) || !f.Matches("Анна", place, placements) {
		t.Fatal("history visibility ignored")
	}
	place.Contacts = &contacts
	f.Search = "900"
	if f.Matches("Анна", place, placements) {
		t.Fatal("former contact matched")
	}
}

func TestHiddenContactCannotReturnThroughLocalCopy(t *testing.T) {
	a, b := uuid.New(), uuid.New()
	excluded := []uuid.UUID{a}
	mode := contracts.WorkContactVisibilityExcept
	login := true
	contacts := []contracts.WorkContact{
		{Id: uuid.New(), Kind: "phone", Value: "+79991112233", Visibility: &mode, ExcludedEnterpriseIds: &excluded, ForLogin: &login},
		{Id: uuid.New(), Kind: "email", Value: "test@example.test", Visibility: &mode, ExcludedEnterpriseIds: &excluded},
	}
	settings := ProfileSettings{Profile: contracts.WorkProfile{Contacts: &contacts}}
	local := func(tenant uuid.UUID, self bool) []contracts.WorkContact {
		return settings.VisibleContacts(tenant, uuid.New(), "+7 (999) 111-22-33", "TEST@example.test", self)
	}
	if len(local(a, false)) != 0 || len(local(a, true)) != 2 {
		t.Fatal("hidden local duplicate or lost own contacts")
	}
	visible := local(b, false)
	if len(visible) != 2 || visible[0].ForLogin != nil || visible[0].Visibility != nil || visible[0].ExcludedEnterpriseIds != nil {
		t.Fatal("incorrect public projection")
	}
	old := settings.VisibleContacts(a, uuid.New(), "+79992221111", "", false)
	if len(old) != 1 || old[0].Value != "+79992221111" {
		t.Fatal("login value replaced a different workplace contact")
	}
}
