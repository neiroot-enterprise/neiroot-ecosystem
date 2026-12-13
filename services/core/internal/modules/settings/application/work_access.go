package application

import (
	"context"

	eco "neiroot/services/core/internal/modules/ecosystem/application"
	"neiroot/services/core/internal/modules/settings/domain"
)

type WorkMembership interface {
	Membership(context.Context, string, string) (domain.Role, string, error)
	PeriodAccess(context.Context, string, string, eco.EmploymentFacts, domain.AssignmentAccess) (domain.AssignmentAccess, error)
}

type WorkParticipation interface {
	EmploymentFacts(context.Context, string, string) (eco.EmploymentFacts, error)
}

// WorkAccess reads current facts in the transaction of the calling operation.
type WorkAccess struct {
	Membership    WorkMembership
	Participation WorkParticipation
}

func (s WorkAccess) ForSubject(ctx context.Context, tenant, subject string) (domain.AssignmentAccess, error) {
	access := domain.AssignmentAccess{Enterprise: tenant}
	role, employee, err := s.Membership.Membership(ctx, tenant, subject)
	if err != nil {
		return access, err
	}
	access.Owner = role == domain.Owner
	if employee == "" {
		return access, nil
	}
	facts, err := s.Participation.EmploymentFacts(ctx, tenant, employee)
	if err != nil || facts.Period == "" {
		return access, err
	}
	return s.Membership.PeriodAccess(ctx, tenant, employee, facts, access)
}
