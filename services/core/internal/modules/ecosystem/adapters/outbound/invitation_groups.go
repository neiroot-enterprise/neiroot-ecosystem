package outbound

import (
	"context"
	"errors"
	"github.com/jackc/pgx/v5"
	"neiroot/internal/platform/storage"
)

type InvitationRoute struct {
	Enterprise, Employee, Period, Invitation string
}
type InvitationBatch struct {
	ID, Revision, Hash, LastCommand string
	Ciphertext                      []byte
	Routes                          []InvitationRoute
}

// WithinInvitationBatch serializes owner changes with redemption. The caller
// opens separate transactions in each authorized enterprise, never registry SQL
// against the employee databases. A read does not extend an invitation.
func (w EmployeeWorkspaces) WithinInvitationBatch(ctx context.Context, tenant, employee, hash string, initial *InvitationBatch, fn func(*InvitationBatch) error) error {
	return w.Registry.Within(storage.SeparateTransaction(ctx), tenant, func(tx context.Context) error {
		q := w.Registry.Q(tx)
		const cols = "id::text,revision::text,token_hash,ciphertext,routes,last_command"
		var row pgx.Row
		if initial != nil {
			var orgs, people []string
			for _, r := range initial.Routes {
				orgs = append(orgs, r.Enterprise)
				people = append(people, r.Employee)
			}
			_, err := q.Exec(tx, `INSERT INTO ecosystem.invitation_groups (id,enterprises,employees,routes,revision,token_hash,ciphertext)
   VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(id) DO NOTHING`, initial.ID, orgs, people, initial.Routes, initial.Revision, initial.Hash, initial.Ciphertext)
			if err != nil {
				return err
			}
			row = q.QueryRow(tx, "SELECT "+cols+" FROM ecosystem.invitation_groups WHERE id=$1 FOR UPDATE", initial.ID)
		} else if hash != "" {
			row = q.QueryRow(tx, "SELECT "+cols+" FROM ecosystem.invitation_groups WHERE token_hash=$1 AND enterprises[1]=$2 FOR UPDATE", hash, tenant)
		} else {
			row = q.QueryRow(tx, "SELECT "+cols+" FROM ecosystem.invitation_groups WHERE employees @> ARRAY[$1::text] AND enterprises[array_position(employees,$1::text)]=$2 FOR UPDATE", employee, tenant)
		}
		var b InvitationBatch
		err := row.Scan(&b.ID, &b.Revision, &b.Hash, &b.Ciphertext, &b.Routes, &b.LastCommand)
		if errors.Is(err, pgx.ErrNoRows) && initial == nil {
			return fn(nil)
		}
		if err != nil {
			return err
		}
		rev, last := b.Revision, b.LastCommand
		if err = fn(&b); err != nil {
			return err
		}
		if b.Revision == rev && last == b.LastCommand {
			return nil
		}
		_, err = q.Exec(tx, "UPDATE ecosystem.invitation_groups SET revision=$2,token_hash=$3,ciphertext=$4,routes=$5,last_command=$6 WHERE id=$1", b.ID, b.Revision, b.Hash, b.Ciphertext, b.Routes, b.LastCommand)
		return err
	})
}

// InvitationGroups returns opaque batch ids only for the visible local periods.
// The directory must never fetch extra employee records from delivery routes.
func (w EmployeeWorkspaces) InvitationGroups(ctx context.Context, tenant string, employees []string) (map[string]string, error) {
	groups := map[string]string{}
	if len(employees) == 0 {
		return groups, nil
	}
	err := w.Registry.Within(storage.SeparateTransaction(ctx), tenant, func(tx context.Context) error {
		rows, err := w.Registry.Q(tx).Query(tx, `SELECT g.id::text, member->>'Period'
 FROM ecosystem.invitation_groups g CROSS JOIN LATERAL jsonb_array_elements(g.routes) member
 WHERE g.employees && $2::text[] AND member->>'Enterprise'=$1 AND member->>'Employee'=ANY($2::text[])`, tenant, employees)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var group, period string
			if err := rows.Scan(&group, &period); err != nil {
				return err
			}
			groups[period] = group
		}
		return rows.Err()
	})
	return groups, err
}
