package application

import (
	"context"
	"github.com/google/uuid"
	"neiroot/internal/contracts"
	"time"
)

type NotificationPeriod struct {
	Employee, Name, ID string
	End, Rehire        *time.Time
}
type NotificationDecision struct {
	ID, Period, State string
	At                time.Time
}
type NotificationHold struct {
	Period, ID string
	Start      time.Time
	End        *time.Time
}

type NotificationWork interface {
	NotificationPeriods(context.Context, string, string, bool) ([]NotificationPeriod, error)
	NotificationDecisions(context.Context, string) ([]NotificationDecision, error)
}
type NotificationAccess interface {
	NotificationHolds(context.Context, string, string, bool) ([]NotificationHold, error)
}

type NotificationReader struct {
	Work              NotificationWork
	Access            NotificationAccess
	Tenant, Name, Own string
	Hire, Dismiss     bool
	CanDismiss        func(string) bool
}

// Project records only after checking current rights in this workplace. Personal
// events never carry a decision, the manager's identity or a dismissal reason.
func (r NotificationReader) Read(ctx context.Context) ([]contracts.WorkNotification, error) {
	if r.Own == "" && !r.Hire && !r.Dismiss {
		return nil, nil
	}
	periods, err := r.Work.NotificationPeriods(ctx, r.Tenant, r.Own, r.Hire || r.Dismiss)
	if err != nil {
		return nil, err
	}
	byID := map[string]NotificationPeriod{}
	var result []contracts.WorkNotification
	add := func(p NotificationPeriod, id string, k contracts.WorkNotificationKind, at time.Time) {
		item := contracts.WorkNotification{Id: r.Tenant + ":" + id + ":" + string(k), Kind: k, OccurredAt: at, EnterpriseId: uuid.MustParse(r.Tenant), EnterpriseName: r.Name}
		if p.Employee != r.Own {
			employee := uuid.MustParse(p.Employee)
			item.EmployeeId = &employee
			item.EmployeeName = &p.Name
		}
		result = append(result, item)
	}
	for _, p := range periods {
		byID[p.ID] = p
		if p.Rehire != nil && (r.Hire || p.Employee == r.Own) {
			add(p, p.ID, contracts.Rehired, *p.Rehire)
		}
		if p.Employee == r.Own && p.End != nil {
			add(p, p.ID, contracts.Dismissed, *p.End)
		}
	}
	type release struct {
		period string
		at     int64
	}
	cancelled := map[release]bool{}
	if r.Dismiss {
		decisions, err := r.Work.NotificationDecisions(ctx, r.Tenant)
		if err != nil {
			return nil, err
		}
		for _, d := range decisions {
			p, ok := byID[d.Period]
			if !ok || p.Employee == r.Own {
				continue
			}
			if !r.CanDismiss(p.ID) {
				continue
			}
			switch d.State {
			case "awaiting_decision":
				if p.End == nil {
					add(p, d.ID, contracts.Decision, d.At)
				}
			case "completed":
				add(p, d.ID, contracts.Dismissed, d.At)
			case "cancelled":
				add(p, d.ID, contracts.Cancelled, d.At)
				cancelled[release{p.ID, d.At.UnixMicro()}] = true
			}
		}
	}
	holds, err := r.Access.NotificationHolds(ctx, r.Tenant, r.Own, r.Hire)
	if err != nil {
		return nil, err
	}
	for _, h := range holds {
		p, ok := byID[h.Period]
		if !ok || (!r.Hire && p.Employee != r.Own) {
			continue
		}
		add(p, h.ID, contracts.Suspended, h.Start)
		// A cancellation and its automatic release have the same transaction time.
		// Readers who can see that decision need only one result in their history.
		if h.End != nil && (p.End == nil || h.End.Before(*p.End)) && !cancelled[release{p.ID, h.End.UnixMicro()}] {
			add(p, h.ID, contracts.Resumed, *h.End)
		}
	}
	return result, nil
}
