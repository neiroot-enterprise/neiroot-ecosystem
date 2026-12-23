package main

import (
	"context"
	"crypto/sha256"
	"fmt"
	"net/http"
	"slices"
	"strings"

	"github.com/google/uuid"
	"neiroot/internal/contracts"
	"neiroot/internal/platform"
	"neiroot/internal/platform/storage"
	pg "neiroot/services/core/internal/modules/ecosystem/adapters/outbound"

	settings "neiroot/services/core/internal/modules/settings/application"
)

type batch = pg.InvitationBatch
type route = pg.InvitationRoute

func (bctx *batchContext) secret() settings.Invitation {
	b := bctx.b
	return settings.Invitation{ID: b.Revision, TenantID: b.Routes[0].Enterprise, EmployeeID: b.ID, Hash: b.Hash}
}

type batchContext struct {
	h employeeWorkspaceHTTP
	b *batch
}

func (g batchContext) rotate() error {
	g.b.Revision = platform.UUID()
	token := platform.Random()
	g.b.Hash = fmt.Sprintf("%x", sha256.Sum256([]byte(token)))
	inv := g.secret()
	inv.Token = token
	var err error
	g.b.Ciphertext, err = g.h.cipher.Encrypt(inv)
	return err
}
func (g batchContext) url() (string, error) {
	inv := g.secret()
	token, err := g.h.cipher.Decrypt(inv, g.b.Ciphertext)
	if err != nil {
		return "", err
	}
	return platform.EmployeeInvitationURL(g.h.publicURL, true, inv.TenantID, token), nil
}

type batchMember struct {
	s     employeeSession
	tx    context.Context
	ref   *route
	inv   settings.Invitation
	state string
}

// Hold enterprise locks in stable order until all validations and writes succeed.
// Keep the original display order and do not pass a transaction across databases.
func (g batchContext) withMembers(ctx context.Context, manage, creating bool, run func([]batchMember) error) error {
	members := make([]batchMember, len(g.b.Routes))
	order := make([]int, len(members))
	for i := range order {
		order[i] = i
	}
	slices.SortFunc(order, func(i, j int) int { return strings.Compare(g.b.Routes[i].Enterprise, g.b.Routes[j].Enterprise) })
	var next func(int) error
	next = func(n int) error {
		if n == len(order) {
			return run(members)
		}
		i := order[n]
		r := &g.b.Routes[i]
		s, err := g.h.session(ctx, r.Enterprise)
		if err != nil {
			return err
		}
		defer s.workspace.DB.Pool.Close()
		s.employee = r.Employee
		return s.workspace.DB.Within(storage.SeparateTransaction(ctx), s.tenant, func(tx context.Context) error {
			m := &members[i]
			m.tx, m.ref, m.s = tx, r, s
			if !creating && s.workspace.Archived {
				m.state = "closed"
				return next(n + 1)
			}
			if manage {
				if _, err := s.authorizeHire(tx, s.actor.Subject, true); err != nil {
					return err
				}
			}
			if !creating {
				if err := s.members.LockGrant(tx, s.tenant, r.Employee); err != nil {
					return err
				}
				period, err := s.repo.OpenPeriod(tx, s.tenant, r.Employee)
				if err != nil {
					return err
				}
				if period != r.Period {
					m.state = "closed"
					return next(n + 1)
				}
				if err := m.read(); err != nil {
					return err
				}
				if m.inv.ID != r.Invitation {
					m.state = "closed"
				}
			}
			return next(n + 1)
		})
	}
	return next(0)
}
func (m *batchMember) read() error {
	s := m.s
	inv, err := s.members.CurrentInvitation(m.tx, s.tenant, m.ref.Employee)
	if err != nil {
		return err
	}
	grants, err := s.members.Grants(m.tx, s.tenant, []string{m.ref.Employee})
	if err != nil {
		return err
	}
	m.inv = inv
	m.state = grants[m.ref.Employee].InvitationState
	if grants[m.ref.Employee].AccessRevoked {
		m.state = "closed"
	}
	return nil
}

func (h employeeWorkspaceHTTP) createInvitationBatch(ctx context.Context, source employeeSession, key string, input contracts.CreateEmployeeInput, scope string, plans map[string]initialEmployment) (contracts.CreateEmployeeResult, error) {
	var result contracts.CreateEmployeeResult
	if len(key) < 16 || len(key) > 100 {
		return result, platform.Fail(400, "idempotency_required", "Повторите создание приглашения.")
	}
	b := &batch{ID: uuid.NewSHA1(uuid.NameSpaceOID, []byte("invite:"+source.tenant+":"+source.actor.Subject+":"+key)).String()}
	b.Routes = append(b.Routes, route{Enterprise: source.tenant})
	for id := range plans {
		if id != source.tenant {
			b.Routes = append(b.Routes, route{Enterprise: id})
		}
	}
	slices.SortFunc(b.Routes[1:], func(a, b route) int { return strings.Compare(a.Enterprise, b.Enterprise) })
	g := batchContext{h, b}
	if err := g.rotate(); err != nil {
		return result, err
	}
	active := map[string]bool{}
	err := g.withMembers(ctx, true, true, func(ms []batchMember) error {
		for i, m := range ms {
			s := m.s
			plan := plans[s.tenant]
			local := input
			local.Role = plan.Role
			check := func(tx context.Context, id string) error { return s.checkInitial(tx, s.actor.Subject, id, plan) }
			add := func(tx context.Context, period string) error {
				return s.addEmploymentPlacements(tx, period, plan.Placements)
			}
			k := key
			if i > 0 {
				k = uuid.NewSHA1(uuid.NameSpaceOID, []byte(b.ID+":"+s.tenant)).String()
			}
			created, err := s.assignments.CreateEmployee(m.tx, s.actor.Subject, s.tenant, k, local, "batch:"+b.ID+scope, check, add)
			if err != nil {
				return err
			}
			if i == 0 {
				result = created
			}
			m.ref.Employee = created.Employee.ID
			m.ref.Period, err = s.repo.OpenPeriod(m.tx, s.tenant, m.ref.Employee)
			if err != nil {
				return err
			}
			if err = m.read(); err != nil {
				return err
			}
			m.ref.Invitation = m.inv.ID
			active[m.inv.ID] = m.state == "pending"
		}
		return nil
	})
	if err != nil {
		return result, err
	}
	err = h.workspaces.WithinInvitationBatch(ctx, source.tenant, "", "", b, func(saved *batch) error {
		// A replay after expiry or revocation must not return an inactive URL.
		result.InvitationURL = ""
		for _, r := range saved.Routes {
			if active[r.Invitation] {
				var err error
				result.InvitationURL, err = (batchContext{h, saved}).url()
				return err
			}
		}
		return nil
	})
	return result, err
}

func (g batchContext) view(ms []batchMember) (contracts.InvitationGroup, error) {
	out := contracts.InvitationGroup{Grouped: true, Version: &g.b.Revision, Places: []contracts.InvitationPlace{}}
	for _, m := range ms {
		if m.state == "closed" {
			continue
		}
		out.Places = append(out.Places, contracts.InvitationPlace{EnterpriseId: m.s.tenant, Name: m.s.workspace.Name, State: m.state, ExpiresAt: m.inv.ExpiresAt})
		if m.state == "pending" && (out.ExpiresAt == nil || out.ExpiresAt.Before(m.inv.ExpiresAt)) {
			t := m.inv.ExpiresAt
			out.ExpiresAt = &t
		}
	}
	if out.ExpiresAt != nil {
		url, err := g.url()
		if err != nil {
			return out, err
		}
		out.InvitationUrl = &url
	}
	return out, nil
}
func changed() error {
	return platform.Fail(409, "invitation_changed", "Приглашения изменились. Обновите карточку.")
}
func (h employeeWorkspaceHTTP) invitationGroup(w http.ResponseWriter, r *http.Request, s employeeSession) (any, error) {
	w.Header().Set("Cache-Control", "no-store")
	ctx := r.Context()
	var cmd contracts.InvitationCommand
	write := r.Method == http.MethodPost
	key := r.Header.Get("Idempotency-Key")
	if write {
		if err := platform.Decode(w, r, &cmd); err != nil {
			return nil, err
		}
		if len(key) < 16 || len(key) > 100 {
			return nil, platform.Fail(400, "idempotency_required", "Повторите действие.")
		}
	}
	out := contracts.InvitationGroup{Places: []contracts.InvitationPlace{}}
	err := h.workspaces.WithinInvitationBatch(ctx, s.tenant, s.employee, "", nil, func(b *batch) error {
		if b == nil {
			if write {
				return changed()
			}
			return nil
		}
		g := batchContext{h, b}
		return g.withMembers(ctx, true, false, func(ms []batchMember) error {
			var err error
			current := false
			for _, m := range ms {
				if m.s.tenant == s.tenant && m.ref.Employee == s.employee && m.state != "closed" {
					current = true
				}
			}
			if !current {
				if write {
					return changed()
				}
				return nil
			}
			if write {
				fingerprint := fmt.Sprintf("%x", sha256.Sum256([]byte(fmt.Sprint(s.actor.Subject, key, cmd))))
				if b.LastCommand != fingerprint {
					if cmd.Version != b.Revision {
						return changed()
					}
					if err = g.apply(ms, cmd, key); err != nil {
						return err
					}
					b.LastCommand = fingerprint
				}
			}
			out, err = g.view(ms)
			return err
		})
	})
	if err == nil && write {
		h.syncBatch(ctx, out.Places)
	}
	return out, err
}
func (h employeeWorkspaceHTTP) syncBatch(ctx context.Context, places []contracts.InvitationPlace) {
	for _, p := range places {
		s, err := h.session(ctx, p.EnterpriseId)
		if err == nil {
			h.syncInvitationRoutes(ctx, s)
			s.workspace.DB.Pool.Close()
		}
	}
}
func (g batchContext) apply(ms []batchMember, cmd contracts.InvitationCommand, key string) error {
	if len(cmd.EnterpriseIds) == 0 {
		return changed()
	}
	targets := 0
	for _, m := range ms {
		selected := slices.Contains(cmd.EnterpriseIds, m.s.tenant)
		if cmd.Action == "renew" && (m.state == "pending") != selected {
			return changed()
		}
		if !selected {
			continue
		}
		targets++
		switch cmd.Action {
		case "cancel", "renew":
			if m.state != "pending" {
				return changed()
			}
		case "repeat":
			if m.state != "expired" && m.state != "declined" && m.state != "revoked" {
				return changed()
			}
		default:
			return changed()
		}
	}
	if targets != len(cmd.EnterpriseIds) {
		return changed()
	}
	for i := range ms {
		m := &ms[i]
		if !slices.Contains(cmd.EnterpriseIds, m.s.tenant) {
			continue
		}
		var err error
		version := m.inv.ID
		if cmd.Action == "repeat" {
			version = m.state
		}
		if cmd.Action == "cancel" {
			_, err = m.s.revokeEmployeeInvitation(m.tx, m.ref.Period, key, version)
		} else {
			_, err = m.s.reissueEmployeeInvitation(m.tx, m.ref.Period, key, version)
		}
		if err != nil {
			return err
		}
		if err = m.read(); err != nil {
			return err
		}
		m.ref.Invitation = m.inv.ID
	}
	if cmd.Action == "cancel" {
		// Cancellation removes only the target. Preserve the link for other recipients.
		return nil
	}
	return g.rotate()
}

// A group link discovers pending invitations only. Access is still granted by
// the independent, subject-checked inbox decision for each enterprise.
func (h employeeWorkspaceHTTP) deliverGroup(ctx context.Context, s employeeSession, token string, registration *contracts.EnterpriseInvitationRegistration, claim bool) (any, bool, error) {
	var found bool
	var result contracts.EnterpriseInvitation
	var places []contracts.InvitationPlace
	hash := fmt.Sprintf("%x", sha256.Sum256([]byte(token)))
	err := h.workspaces.WithinInvitationBatch(ctx, s.tenant, "", hash, nil, func(b *batch) error {
		if b == nil {
			return nil
		}
		found = true
		g := batchContext{h, b}
		return g.withMembers(ctx, false, false, func(ms []batchMember) error {
			var names []string
			var active []batchMember
			for _, m := range ms {
				if m.state != "pending" || m.inv.Token == "" {
					continue
				}
				detail, err := m.s.settings.Resolve(m.tx, m.inv.Token)
				if err != nil {
					return err
				}
				d := detail.(contracts.EnterpriseInvitation)
				if len(active) == 0 {
					result = d
				}
				if !strings.EqualFold(result.Email, d.Email) {
					return changed()
				}
				if d.LoginRequired {
					result.LoginRequired = true
				}
				names = append(names, d.EnterpriseName)
				active = append(active, m)
				places = append(places, contracts.InvitationPlace{EnterpriseId: m.s.tenant})
			}
			if len(active) == 0 {
				if !claim && registration == nil && allInvitationsAccepted(ms) {
					return platform.Fail(409, "invitation_group_accepted", "Все приглашения приняты.")
				}
				return platform.Fail(410, "invitation_expired", "Нет действующих приглашений. Обратитесь к отправителю.")
			}
			yes := true
			result.Grouped = &yes
			result.EnterpriseName = strings.Join(names, "», «")
			if registration != nil {
				if result.LoginRequired {
					return platform.Fail(409, "login_required", "Войдите в существующий аккаунт.")
				}
				first := active[0]
				input := *registration
				input.Token = first.inv.Token
				if err := first.s.settings.RegisterInvitee(first.tx, input); err != nil {
					return err
				}
				reg, err := first.s.members.Registration(first.tx, first.inv)
				if err != nil {
					return err
				}
				if reg.Subject == "" {
					return changed()
				}
				for _, m := range active[1:] {
					if err = m.s.repo.CheckInvitationProfile(m.tx, m.s.tenant, m.s.employee, reg.Profile); err != nil {
						return err
					}
					prior, err := m.s.members.Registration(m.tx, m.inv)
					if err != nil {
						return err
					}
					if prior.OperationID != "" && prior.Subject != reg.Subject {
						return changed()
					}
					reg.OperationID = m.inv.ID
					if err = m.s.members.SaveRegistration(m.tx, m.inv, reg); err != nil {
						return err
					}
				}
			}
			if claim {
				if s.actor.Subject == "" || !strings.EqualFold(result.Email, s.actor.Email) {
					return platform.Fail(403, "invitation_email_mismatch", "Войдите с email из приглашения.")
				}
				for _, m := range active {
					inv, err := m.s.members.Lookup(m.tx, m.inv.Hash, true)
					if err != nil {
						return err
					}
					reg, err := m.s.members.Registration(m.tx, inv)
					if err != nil {
						return err
					}
					if reg.OperationID != "" {
						if reg.Subject != s.actor.Subject || reg.OperationID != inv.ID {
							return changed()
						}
						continue
					}
					if inv.ReturningSubject != "" && inv.ReturningSubject != s.actor.Subject {
						return changed()
					}
					if err = m.s.members.RememberRecipient(m.tx, inv, s.actor.Subject); err != nil {
						return err
					}
				}
			}
			return nil
		})
	})
	if found && err == nil && (claim || registration != nil) {
		h.syncBatch(ctx, places)
	}
	return result, found, err
}

func (h employeeWorkspaceHTTP) claimGroup(w http.ResponseWriter, r *http.Request, s employeeSession) (any, error) {
	var input contracts.TokenInput
	if err := platform.Decode(w, r, &input); err != nil {
		return nil, err
	}
	_, found, err := h.deliverGroup(r.Context(), s, input.Token, nil, true)
	if err == nil && !found {
		return nil, platform.Fail(410, "invitation_expired", "Ссылка больше не действует.")
	}
	return nil, err
}

func allInvitationsAccepted(ms []batchMember) bool {
	for _, m := range ms {
		if m.state != "accepted" || m.inv.Revoked || m.inv.AcceptedBy == "" {
			return false
		}
	}
	return len(ms) > 0
}

// The public resolver reports completion only. Read names separately under
// the signed-in identity, with no partial result for mixed groups.
func (h employeeWorkspaceHTTP) invitationReceipt(w http.ResponseWriter, r *http.Request, s employeeSession) (any, error) {
	w.Header().Set("Cache-Control", "no-store")
	var input contracts.TokenInput
	if err := platform.Decode(w, r, &input); err != nil {
		return nil, err
	}
	missing := platform.Fail(404, "invitation_not_found", "Приглашение не найдено.")
	if len(input.Token) != 64 || s.actor.Subject == "" || s.workspace.Archived {
		return nil, missing
	}
	ctx := r.Context()
	hash := fmt.Sprintf("%x", sha256.Sum256([]byte(input.Token)))
	var names []string
	err := h.workspaces.WithinInvitationBatch(ctx, s.tenant, "", hash, nil, func(b *batch) error {
		if b == nil {
			return nil
		}
		return (batchContext{h, b}).withMembers(ctx, false, false, func(ms []batchMember) error {
			if !allInvitationsAccepted(ms) {
				return missing
			}
			for _, m := range ms {
				if m.inv.AcceptedBy != s.actor.Subject {
					return missing
				}
				_, employee, err := m.s.members.Membership(m.tx, m.s.tenant, s.actor.Subject)
				if err != nil {
					return err
				}
				if employee != m.ref.Employee {
					return missing
				}
				names = append(names, m.s.workspace.Name)
			}
			return nil
		})
	})
	if err != nil {
		return nil, err
	}
	if len(names) > 0 {
		return names, nil
	}
	err = s.workspace.DB.Within(ctx, s.tenant, func(tx context.Context) error {
		inv, err := s.members.Lookup(tx, hash, false)
		if err != nil {
			return err
		}
		if inv.TenantID != s.tenant || inv.Revoked || inv.AcceptedBy != s.actor.Subject {
			return missing
		}
		_, employee, err := s.members.Membership(tx, s.tenant, s.actor.Subject)
		if err != nil {
			return err
		}
		if employee != inv.EmployeeID {
			return missing
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return []string{s.workspace.Name}, nil
}
