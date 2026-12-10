package contracts

import (
	"encoding/json"
	"reflect"
	"testing"
)

func TestEmploymentVisibility(t *testing.T) {
	const id = "10000000-0000-4000-8000-000000000001"
	for _, tc := range []struct {
		input string
		dst   any
	}{
		{`{"id":"` + id + `","state":"closed"}`, &WorkPeriod{}},
		{`{"id":"` + id + `","state":"closed","dates":{"startedAt":null,"endedAt":null}}`, &WorkPeriod{}},
		{`{"positionId":"` + id + `"}`, &WorkPlacement{}},
		{`{"periodId":"` + id + `","middleName":""}`, &WorkCorrection{}},
		{`{"periodId":"` + id + `","firstName":"Test"}`, &WorkCorrection{}},
	} {
		var before, after any
		if err := json.Unmarshal([]byte(tc.input), tc.dst); err != nil {
			t.Fatal(err)
		}
		b, err := json.Marshal(tc.dst)
		if err != nil {
			t.Fatal(err)
		}
		if err := json.Unmarshal([]byte(tc.input), &before); err != nil {
			t.Fatal(err)
		}
		if err := json.Unmarshal(b, &after); err != nil {
			t.Fatal(err)
		}
		if !reflect.DeepEqual(before, after) {
			t.Fatalf("%s became %s", tc.input, b)
		}
	}
}

func TestInvitationOmitsPassword(t *testing.T) {
	var request WorkCreate
	if err := request.FromWorkInviteCreate(WorkInviteCreate{Mode: WorkInviteCreateModeValue, Role: "user", Email: "a@example.invalid", Phone: "+10000000000", FirstName: "Test", LastName: "Invite"}); err != nil {
		t.Fatal(err)
	}
	b, err := json.Marshal(request)
	if err != nil {
		t.Fatal(err)
	}
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(b, &fields); err != nil {
		t.Fatal(err)
	}
	if _, present := fields["password"]; present || string(fields["mode"]) != `"invite"` {
		t.Fatal("incorrect invitation fields")
	}
}
