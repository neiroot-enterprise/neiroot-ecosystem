package application

import (
	"context"
	"github.com/google/uuid"
	"neiroot/internal/contracts"
	"testing"
	"time"
)

type noticeFacts struct {
	period   NotificationPeriod
	hold     NotificationHold
	decision NotificationDecision
}

func (f noticeFacts) NotificationPeriods(context.Context, string, string, bool) ([]NotificationPeriod, error) {
	return []NotificationPeriod{f.period}, nil
}
func (f noticeFacts) NotificationDecisions(context.Context, string) ([]NotificationDecision, error) {
	return []NotificationDecision{f.decision}, nil
}
func (f noticeFacts) NotificationHolds(context.Context, string, string, bool) ([]NotificationHold, error) {
	return []NotificationHold{f.hold}, nil
}

func TestNotificationVisibilityAndDismissal(t *testing.T) {
	now := time.Now()
	f := noticeFacts{
		period:   NotificationPeriod{Employee: uuid.NewString(), Name: "Тест", ID: "period"},
		hold:     NotificationHold{ID: "hold", Period: "period", Start: now.Add(-time.Hour)},
		decision: NotificationDecision{ID: "request", Period: "period", State: "awaiting_decision", At: now},
	}
	r := NotificationReader{Tenant: uuid.NewString(), Own: f.period.Employee}
	check := func(want ...contracts.WorkNotificationKind) []contracts.WorkNotification {
		t.Helper()
		r.Work = f
		r.Access = f
		got, err := r.Read(context.Background())
		if err != nil || len(got) != len(want) {
			t.Fatalf("expected %v, got %v, error %v", want, got, err)
		}
		for i, k := range want {
			if got[i].Kind != k {
				t.Fatalf("unexpected event %v", got[i])
			}
		}
		return got
	}
	personal := check(contracts.Suspended)
	if personal[0].EmployeeId != nil || personal[0].EmployeeName != nil {
		t.Fatal("personal notice must not include a management link")
	}
	r.Own = ""
	r.Dismiss = true
	r.CanDismiss = func(string) bool { return false }
	check()
	r.CanDismiss = func(p string) bool { return p == f.period.ID }
	check(contracts.Decision)
	r.Hire = true
	check(contracts.Decision, contracts.Suspended)
	f.decision.State = "cancelled"
	check(contracts.Cancelled, contracts.Suspended)
	f.hold.End = &now
	check(contracts.Cancelled, contracts.Suspended)
	r.Dismiss = false
	check(contracts.Suspended, contracts.Resumed)
	r.Dismiss = true
	f.decision.State = "completed"
	f.period.End = &now
	check(contracts.Dismissed, contracts.Suspended)
	r.Own = f.period.Employee
	check(contracts.Dismissed, contracts.Suspended)
}
