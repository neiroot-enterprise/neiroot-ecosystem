package application

import (
	"context"
	"errors"
	"fmt"
)

type ParticipationMember struct {
	Employee, Issuer, Subject, Role string
	Revoked                         bool
}

type ParticipationFacts struct {
	Active, Direct, History, Owner, UnboundTransfer bool
	Period                                          string
	Departments                                     []string
}

type ParticipationWork interface {
	LockTransition(context.Context) error
	TransitionFacts(context.Context, string, ParticipationMember) (ParticipationFacts, error)
	ImportEmployment(context.Context, string, string, []string) (string, error)
}

type ParticipationAccess interface {
	TransitionMembers(context.Context, string) ([]ParticipationMember, error)
	CheckTransitionRole(context.Context, string, string, string, string) error
	CheckLegacyPermissions(context.Context, string, []string) error
	StartEmploymentRole(context.Context, string, string, string, string) error
	RevokeAssignmentAccess(context.Context, string, string) error
	QueueParticipation(context.Context, string, string) error
}

type ParticipationTransition struct {
	Tx            Transactions
	Work          ParticipationWork
	Access        ParticipationAccess
	PublishedRole func(context.Context, string, string, string) (string, error)
}

type TransitionSummary struct {
	Periods, Departments, Revocations, Publications, Withdrawals int
}

type transitionAction struct{ importPeriod, revoke, publish bool }

func decideParticipation(m ParticipationMember, f ParticipationFacts, published string) (transitionAction, error) {
	var a transitionAction
	if f.Owner && m.Role == "owner" {
		return a, nil
	}
	if f.Owner || (m.Role != "user" && m.Role != "admin") {
		return a, errors.New("ownership and membership disagree")
	}
	if m.Revoked && f.Period != "" {
		return a, errors.New("revoked member has open period")
	}
	if !m.Revoked && f.Period == "" {
		if f.UnboundTransfer {
			return a, errors.New("transfer without confirmed source period")
		}
		if f.History {
			a.revoke = true
		} else {
			if !f.Active || !f.Direct {
				return a, errors.New("unconfirmed legacy employment")
			}
			a.importPeriod = true
		}
	}
	if !m.Revoked && !a.revoke && !f.Active {
		return a, errors.New("inactive linked employee")
	}
	if m.Revoked || a.revoke {
		a.publish = published != ""
	} else {
		a.publish = published != m.Role
	}
	return a, nil
}

// Run recalculates under the workspace locks, never applying an earlier preview.
// An unlinked invitation is handled separately and cannot establish participation.
func (s ParticipationTransition) Run(ctx context.Context, tenant string, apply bool) (TransitionSummary, error) {
	var summary TransitionSummary
	err := s.Tx.Within(ctx, tenant, func(ctx context.Context) error {
		if err := s.Work.LockTransition(ctx); err != nil {
			return err
		}
		members, err := s.Access.TransitionMembers(ctx, tenant)
		if err != nil {
			return err
		}
		for _, m := range members {
			f, err := s.Work.TransitionFacts(ctx, tenant, m)
			if err != nil {
				return err
			}
			published, err := s.PublishedRole(ctx, tenant, m.Issuer, m.Subject)
			if err != nil {
				return err
			}
			a, err := decideParticipation(m, f, published)
			if err != nil {
				return fmt.Errorf("employee %s: %w", m.Employee, err)
			}
			if f.Period != "" && !f.Owner {
				if err = s.Access.CheckTransitionRole(ctx, tenant, m.Employee, f.Period, m.Role); err != nil {
					return err
				}
			}
			if a.importPeriod {
				if err = s.Access.CheckLegacyPermissions(ctx, tenant, f.Departments); err != nil {
					return err
				}
				summary.Periods++
				summary.Departments += len(f.Departments)
				if apply {
					period, err := s.Work.ImportEmployment(ctx, tenant, m.Employee, f.Departments)
					if err != nil {
						return err
					}
					if err = s.Access.StartEmploymentRole(ctx, tenant, period, m.Employee, m.Role); err != nil {
						return err
					}
				}
			}
			if a.publish {
				if a.revoke || m.Revoked {
					summary.Withdrawals++
				} else {
					summary.Publications++
				}
			}
			if a.revoke {
				summary.Revocations++
				if apply {
					if err = s.Access.RevokeAssignmentAccess(ctx, tenant, m.Employee); err != nil {
						return err
					}
				}
			} else if apply && a.publish {
				if err = s.Access.QueueParticipation(ctx, tenant, m.Employee); err != nil {
					return err
				}
			}
		}
		return nil
	})
	if err != nil {
		return TransitionSummary{}, err
	}
	return summary, nil
}
