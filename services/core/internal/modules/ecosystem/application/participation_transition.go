package application

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
)

type ParticipationMember struct {
	Employee, Issuer, Subject, Role string
	Revoked                         bool
}

type TransitionInvitation struct {
	Employee, ID, Role, Email string
}

type ParticipationFacts struct {
	Pending, TransferTarget                         bool
	Email                                           string
	Active, Direct, History, Owner, UnboundTransfer bool
	Period                                          string
	Departments                                     []string
}

type DepartmentDifference struct {
	Employee, Period, Department string
	LegacyOnly                   bool
}

type ParticipationWork interface {
	RestoreDepartmentLink(context.Context, string, DepartmentDifference) error
	ActiveDepartmentPath(context.Context, string, string) ([]string, error)
	DepartmentLinkDifferences(context.Context, string) ([]DepartmentDifference, error)
	LockTransition(context.Context) error
	TransitionFacts(context.Context, string, ParticipationMember) (ParticipationFacts, error)
	ImportEmployment(context.Context, string, string, []string) (string, error)
}

type ParticipationAccess interface {
	TransitionInvitations(context.Context, string) ([]TransitionInvitation, error)
	BindInvitationPeriod(context.Context, string, string, string) error
	TransitionMembers(context.Context, string) ([]ParticipationMember, error)
	CheckTransitionRole(context.Context, string, string, string, string) error
	CheckLegacyPermissions(context.Context, string, []string) error
	StartEmploymentRole(context.Context, string, string, string, string) error
	RevokeAssignmentAccess(context.Context, string, string) error
	QueueParticipation(context.Context, string, string) error
}

type ParticipationTransition struct {
	ReviewedDepartments string
	Tx                  Transactions
	Work                ParticipationWork
	Access              ParticipationAccess
	PublishedRole       func(context.Context, string, string, string) (string, error)
}

type TransitionSummary struct {
	RestoredAssignments, RestoredLinks                           int
	Periods, Departments, Revocations, Publications, Withdrawals int
	InvitationsBound, TransferInvitations                        int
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
		if err := s.reconcileDepartments(ctx, tenant, apply, &summary); err != nil {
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
				if _, err = s.importPeriod(ctx, tenant, m, f, apply, &summary); err != nil {
					return err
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
		return s.transitionInvitations(ctx, tenant, apply, &summary)
	})
	if err != nil {
		return TransitionSummary{}, err
	}
	return summary, nil
}

func (s ParticipationTransition) importPeriod(ctx context.Context, tenant string, m ParticipationMember, f ParticipationFacts, apply bool, summary *TransitionSummary) (string, error) {
	if err := s.Access.CheckLegacyPermissions(ctx, tenant, f.Departments); err != nil {
		return "", err
	}
	summary.Periods++
	summary.Departments += len(f.Departments)
	if !apply {
		return "", nil
	}
	period, err := s.Work.ImportEmployment(ctx, tenant, m.Employee, f.Departments)
	if err != nil {
		return "", err
	}
	return period, s.Access.StartEmploymentRole(ctx, tenant, period, m.Employee, m.Role)
}

// A target created by a transfer must wait for that operation to start work in B.
func invitationNeedsPeriod(inv TransitionInvitation, f ParticipationFacts) (bool, error) {
	if !f.Pending || f.History || f.UnboundTransfer || inv.Email == "" || inv.Email != f.Email || (inv.Role != "user" && inv.Role != "admin") {
		return false, errors.New("unconfirmed legacy invitation")
	}
	if f.TransferTarget && !f.Direct && len(f.Departments) == 0 {
		return false, nil
	}
	if !f.Direct || f.TransferTarget {
		return false, errors.New("ambiguous legacy invitation assignment")
	}
	return true, nil
}

func (s ParticipationTransition) transitionInvitations(ctx context.Context, tenant string, apply bool, summary *TransitionSummary) error {
	invitations, err := s.Access.TransitionInvitations(ctx, tenant)
	if err != nil {
		return err
	}
	for _, inv := range invitations {
		m := ParticipationMember{Employee: inv.Employee, Role: inv.Role}
		f, err := s.Work.TransitionFacts(ctx, tenant, m)
		if err != nil {
			return err
		}
		bind, err := invitationNeedsPeriod(inv, f)
		if err != nil {
			return fmt.Errorf("employee %s: %w", m.Employee, err)
		}
		if !bind {
			summary.TransferInvitations++
			continue
		}
		period, err := s.importPeriod(ctx, tenant, m, f, apply, summary)
		if err != nil {
			return err
		}
		summary.InvitationsBound++
		if apply {
			if err = s.Access.BindInvitationPeriod(ctx, tenant, inv.ID, period); err != nil {
				return err
			}
		}
	}
	return nil
}

// Bind the review to this tenant, the exact open periods and the direction
// of each difference. A completed retry no longer needs the review.
func checkDepartmentReview(tenant string, changes []DepartmentDifference, review string) error {
	if len(changes) == 0 {
		return nil
	}
	h := sha256.New()
	for _, d := range changes {
		fmt.Fprintf(h, "%s %s %s %s %t\n", tenant, d.Employee, d.Period, d.Department, d.LegacyOnly)
	}
	if fmt.Sprintf("%x", h.Sum(nil)) != review {
		return errors.New("department assignments differ from the reviewed set")
	}
	return nil
}

func (s ParticipationTransition) reconcileDepartments(ctx context.Context, t string, apply bool, summary *TransitionSummary) error {
	changes, err := s.Work.DepartmentLinkDifferences(ctx, t)
	if err != nil {
		return err
	}
	if err = checkDepartmentReview(t, changes, s.ReviewedDepartments); err != nil {
		return err
	}
	var departments []string
	for _, d := range changes {
		if _, err = s.Work.ActiveDepartmentPath(ctx, t, d.Department); err != nil {
			return err
		}
		departments = append(departments, d.Department)
		if d.LegacyOnly {
			summary.RestoredAssignments++
		} else {
			summary.RestoredLinks++
		}
	}
	if err = s.Access.CheckLegacyPermissions(ctx, t, departments); err != nil {
		return err
	}
	if apply {
		for _, d := range changes {
			if err = s.Work.RestoreDepartmentLink(ctx, t, d); err != nil {
				return err
			}
		}
	}
	return nil
}
