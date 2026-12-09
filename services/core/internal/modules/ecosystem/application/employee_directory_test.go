package application

import (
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

	first := EmployeeDirectory(cards, "ТЕСТОВА", 1, 0)
	if first.Total != 2 || len(first.Items) != 1 || first.Items[0].Employee.ID != source.ref.EmployeeID || len(first.Items[0].Enterprises) != 3 {
		t.Fatalf("expected one grouped row on the first page and two people total, got %+v", first)
	}
	second := EmployeeDirectory(cards, "ТЕСТОВА", 1, 1)
	if second.Total != 2 || len(second.Items) != 1 || second.Items[0].Employee.ID != independent.ref.EmployeeID {
		t.Fatalf("independent card with identical contacts should be on the second page, got %+v", second)
	}

	// An inaccessible source may identify a pending group but cannot provide its displayed fields.
	target := makeCard(b, "pending-b", "", 2, source.ref)
	hiddenSource := EmployeeDirectory([]EmployeeDirectoryCard{pending, target}, "", 25, 0)
	if hiddenSource.Total != 1 || len(hiddenSource.Items) != 1 || hiddenSource.Items[0].CardEnterpriseId.String() != b || len(hiddenSource.Items[0].Enterprises) != 2 {
		t.Fatalf("expected only the two visible cards grouped, got %+v", hiddenSource)
	}
}
