package application

import (
	"context"
	"neiroot/internal/platform"
	app "neiroot/services/core/internal/modules/ecosystem/application"
	"neiroot/services/core/internal/modules/settings/domain"
)

type ManualAccessStore interface {
	WorkMembership
	Grants(context.Context, string, []string) (map[string]domain.Grant, error)
	Restrictions(context.Context, string, string) (map[string]domain.Restrictions, error)
	SetManualPause(context.Context, string, string, string, bool) error
}

type ManualAccessWork interface {
	WorkParticipation
	Owns(context.Context, string, string, string) (bool, error)
	OpenPeriod(context.Context, string, string) (string, error)
}

type ManualAccessChange struct {
	Tenant, Issuer, Actor, Employee, Period, Action string
	Version                                         int
}

// Apply runs under the same workplace and employment locks as dismissal.
// Its result includes restrictions that the manual action cannot lift.
func (c ManualAccessChange) Apply(ctx context.Context, members ManualAccessStore, work ManualAccessWork) (bool, error) {
	tenant, actor := c.Tenant, c.Actor
	role, own, err := members.Membership(ctx, tenant, actor)
	if err != nil {
		return false, err
	}
	rights, err := (WorkAccess{Membership: members, Participation: work}).ForSubject(ctx, tenant, actor)
	if err != nil {
		return false, err
	}
	forbidden := platform.Fail(403, "work_access_forbidden", "Нет права управлять рабочим доступом сотрудника.")
	manager := rights.Owner || role == domain.Admin && rights.PeriodOpen && rights.Role == domain.Admin
	if !manager {
		return false, forbidden
	}
	grants, err := members.Grants(ctx, tenant, []string{c.Employee})
	if err != nil {
		return false, err
	}
	g, ok := grants[c.Employee]
	if !ok || g.AccessRevoked {
		return false, forbidden
	}
	owner, err := work.Owns(ctx, tenant, c.Issuer, g.Subject)
	if err != nil {
		return false, err
	}
	if !domain.CanControlAccess(rights.Owner, manager, own == c.Employee || actor == g.Subject, owner, g.Role) {
		return false, forbidden
	}
	period, err := work.OpenPeriod(ctx, tenant, c.Employee)
	if err != nil {
		return false, err
	}
	stale := platform.Fail(409, "work_access_changed", "Состояние изменилось. Выберите предприятие ещё раз.")
	if period != c.Period {
		return false, stale
	}
	target, err := members.PeriodAccess(ctx, tenant, c.Employee, app.EmploymentFacts{Period: period}, domain.AssignmentAccess{})
	if err != nil {
		return false, err
	}
	if !target.PeriodOpen || target.Role != g.Role {
		return false, forbidden
	}
	states, err := members.Restrictions(ctx, tenant, c.Employee)
	if err != nil {
		return false, err
	}
	state := states[period]
	if state.Version == 0 {
		state.Version = 1
	}
	if state.Version != c.Version || state.Action() != c.Action {
		return false, stale
	}
	pause := c.Action == "suspend"
	return pause || state.Automatic, members.SetManualPause(ctx, tenant, period, actor, pause)
}
