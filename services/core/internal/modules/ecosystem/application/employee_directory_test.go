package application

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"
	"neiroot/internal/contracts"
	"neiroot/services/core/internal/modules/ecosystem/domain"
)

func TestEmployeeDirectoryGroupsBeforeSearchAndPagination(t *testing.T) {
	makeCard := func(enterprise, id, subject string, age int, origin EmployeeDirectoryCardRef) EmployeeDirectoryCard {
		return NewEmployeeDirectoryCard(domain.Employee{
			TenantID: enterprise, ID: id, FullName: "Анна Тестова", Phone: "+79990000001",
			CreatedAt: time.Unix(int64(age), 0),
		}, Grant{Subject: subject}, contracts.EmployeeDirectoryEnterprise{Id: uuid.MustParse(enterprise), Name: enterprise}, origin)
	}
	const a = "a0000000-0000-0000-0000-000000000001"
	const b = "b0000000-0000-0000-0000-000000000001"
	const c = "c0000000-0000-0000-0000-000000000001"
	source := makeCard(a, "source", "account", 1, EmployeeDirectoryCardRef{})
	connected := makeCard(b, "connected", "account", 4, EmployeeDirectoryCardRef{})
	pending := makeCard(c, "pending", "", 3, source.ref)
	independent := makeCard(a, "same-contacts", "", 2, EmployeeDirectoryCardRef{})
	cards := []EmployeeDirectoryCard{source, connected, pending, independent}

	first := Directory(cards, DirectoryFilter{Search: "ТЕСТОВА"}, 1, 0, EmployeeDirectoryCardRef{})
	if first.Total != 2 || len(first.Items) != 1 || first.Items[0].Employee.ID != source.ref.EmployeeID || len(first.Items[0].Enterprises) != 3 {
		t.Fatalf("expected one grouped row on the first page and two people total, got %+v", first)
	}
	second := Directory(cards, DirectoryFilter{Search: "ТЕСТОВА"}, 1, 1, EmployeeDirectoryCardRef{})
	if second.Total != 2 || len(second.Items) != 1 || second.Items[0].Employee.ID != independent.ref.EmployeeID {
		t.Fatalf("independent card with identical contacts should be on the second page, got %+v", second)
	}

	// An inaccessible source may identify a pending group but cannot provide its displayed fields.
	target := makeCard(b, "pending-b", "", 2, source.ref)
	hiddenSource := Directory([]EmployeeDirectoryCard{pending, target}, DirectoryFilter{}, 25, 0, EmployeeDirectoryCardRef{})
	if hiddenSource.Total != 1 || len(hiddenSource.Items) != 1 || hiddenSource.Items[0].CardEnterpriseId.String() != b || len(hiddenSource.Items[0].Enterprises) != 2 {
		t.Fatalf("expected only the two visible cards grouped, got %+v", hiddenSource)
	}
}

func TestDirectoryPhotosUseVisibleEnterpriseAndEmployeePair(t *testing.T) {
	a, b := uuid.New(), uuid.New()
	id := uuid.NewString()
	cards := []EmployeeDirectoryCard{}
	for i, enterprise := range []uuid.UUID{a, b} {
		cards = append(cards, NewEmployeeDirectoryCard(domain.Employee{ID: id, TenantID: enterprise.String(), FullName: "Анна Тестова", CreatedAt: time.Unix(int64(i), 0)}, Grant{Subject: []string{"first", "second"}[i]}, contracts.EmployeeDirectoryEnterprise{Id: enterprise}, EmployeeDirectoryCardRef{}))
	}
	page := Directory(cards, DirectoryFilter{}, 1, 0, EmployeeDirectoryCardRef{})
	lookup := PhotoLookup(func(_ context.Context, ids []string) (map[string]string, error) {
		if len(ids) != 1 || ids[0] != "second" {
			t.Fatalf("unexpected subjects %v", ids)
		}
		return map[string]string{"second": "photo"}, nil
	})
	if err := lookup.AttachDirectory(context.Background(), cards, page); err != nil {
		t.Fatal(err)
	}
	if len(page.Items) != 1 || page.Items[0].Employee.Photo != "photo" {
		t.Fatal("missing photo for visible employee")
	}
}

func TestDirectoryCountsPeopleBeforePaging(t *testing.T) {
	var cards []EmployeeDirectoryCard
	enterprise := contracts.EmployeeDirectoryEnterprise{Id: uuid.New()}
	for i := 0; i < 150; i++ {
		name := "Сотрудник"
		if i < 12 {
			name = "Анна"
		}
		id := uuid.NewString()
		row := domain.Employee{TenantID: enterprise.Id.String(), ID: id, FullName: name}
		card := NewEmployeeDirectoryCard(row, Grant{Subject: id}, enterprise, EmployeeDirectoryCardRef{})
		card.Project(ProfileSettings{}, false, false, false, false, false, []contracts.WorkAssignment{{State: "active"}, {State: "active"}}, nil)
		cards = append(cards, card)
	}
	for offset, size := range map[int]int{0: 10, 10: 2, 20: 0} {
		page := Directory(cards, DirectoryFilter{Search: "АНН"}, 10, offset, EmployeeDirectoryCardRef{})
		if page.Total != 12 || page.CategoryTotal != 150 || len(page.Items) != size {
			t.Fatalf("offset %d: %d / %d, rows %d", offset, page.Total, page.CategoryTotal, len(page.Items))
		}
	}
}

func TestDirectoryDoesNotLoadPhotosForRevokedOrFormerEmployees(t *testing.T) {
	enterprise := uuid.New()
	for _, revoked := range []bool{false, true} {
		card := NewEmployeeDirectoryCard(domain.Employee{ID: uuid.NewString(), TenantID: enterprise.String()}, Grant{Subject: "hidden", Revoked: revoked}, contracts.EmployeeDirectoryEnterprise{Id: enterprise}, EmployeeDirectoryCardRef{})
		card.Project(ProfileSettings{}, false, !revoked, false, false, false, nil, nil)
		cards := []EmployeeDirectoryCard{card}
		page := Directory(cards, DirectoryFilter{Status: "all"}, 1, 0, EmployeeDirectoryCardRef{})
		if len(page.Items) != 1 {
			t.Fatal("expected a visible row")
		}
		lookup := PhotoLookup(func(context.Context, []string) (map[string]string, error) {
			t.Fatal("unexpected lookup of a non-working employee's photo")
			return nil, nil
		})
		if err := lookup.AttachDirectory(context.Background(), cards, page); err != nil {
			t.Fatal(err)
		}
	}
}

func TestContactConflictRequiresSingleVisibleLocalValue(t *testing.T) {
	enterprise := contracts.EmployeeDirectoryEnterprise{Id: uuid.New()}
	phone, email := "+79000000001", "match@example.test"
	private := contracts.WorkContactVisibility("self")
	makeCard := func(number, address string, contacts ...contracts.WorkContact) EmployeeDirectoryCard {
		e := domain.Employee{ID: uuid.NewString(), TenantID: enterprise.Id.String(), Phone: number, Email: address}
		card := NewEmployeeDirectoryCard(e, Grant{Subject: e.ID}, enterprise, EmployeeDirectoryCardRef{})
		profile := ProfileSettings{}
		profile.Profile.Contacts = &contacts
		card.Project(profile, false, false, true, true, false, nil, nil)
		return card
	}
	query := contracts.WorkMatchQuery{Phone: &phone, Email: &email}
	local := makeCard(phone, "")
	match := MatchContacts([]EmployeeDirectoryCard{local}, query)
	if match.State != "single" || match.ConflictingEnterpriseIds == nil || len(*match.ConflictingEnterpriseIds) != 1 || (*match.ConflictingEnterpriseIds)[0] != enterprise.Id {
		t.Fatal("missing local conflict")
	}
	other := makeCard("", email)
	match = MatchContacts([]EmployeeDirectoryCard{local, other}, query)
	if match.State != "ambiguous" || match.Card != nil || match.Basis != nil || match.ConflictingEnterpriseIds != nil {
		t.Fatal("ambiguous response leaked details")
	}
	hidden := makeCard(phone, "", contracts.WorkContact{Kind: "phone", Value: phone, Visibility: &private})
	extra := makeCard("", "other@example.test", contracts.WorkContact{Kind: "email", Value: email})
	match = MatchContacts([]EmployeeDirectoryCard{hidden, extra}, query)
	if match.State != "single" || match.ConflictingEnterpriseIds != nil || match.Basis == nil || len(*match.Basis) != 1 || (*match.Basis)[0] != "email" {
		t.Fatal("hidden or additional contact caused a false conflict")
	}
}

func TestInvitationDirectoryUsesOnlyVisiblePeriods(t *testing.T) {
	a, b, c := uuid.New(), uuid.New(), uuid.New()
	card := func(id uuid.UUID, subject string) EmployeeDirectoryCard {
		v := NewEmployeeDirectoryCard(domain.Employee{TenantID: id.String(), ID: id.String(), Email: "same@example.test"}, Grant{Subject: subject}, contracts.EmployeeDirectoryEnterprise{Id: id}, EmployeeDirectoryCardRef{})
		v.Place.Period = &contracts.WorkPeriod{Id: id, State: contracts.WorkPeriodStateOpen}
		return v
	}
	groups := map[string]string{a.String(): "shared", b.String(): "shared"}
	for _, tt := range []struct {
		first, second string
		want          int
	}{{"", "", 2}, {"", "one", 2}, {"one", "", 2}, {"one", "two", 3}} {
		cards := []EmployeeDirectoryCard{card(a, tt.first), card(b, tt.second), card(c, "")}
		LinkInvitedCards(cards, groups)
		page := Directory(cards, DirectoryFilter{}, 25, 0, EmployeeDirectoryCardRef{})
		if page.Total != tt.want {
			t.Errorf("subjects %q %q: got %d rows, want %d", tt.first, tt.second, page.Total, tt.want)
		}
	}
}
