package outbound

import (
	"context"

	"github.com/jackc/pgx/v5/pgxpool"

	app "neiroot/services/core/internal/modules/ecosystem/application"
)

type PersonalEcosystems struct {
	Pool *pgxpool.Pool
}

func (p PersonalEcosystems) Load(ctx context.Context, issuer, subject string) (app.PersonalEcosystem, error) {
	_, err := p.Pool.Exec(ctx, `
		INSERT INTO ecosystem.personal_ecosystems (issuer, subject) VALUES ($1, $2)
		ON CONFLICT (issuer, subject) DO NOTHING`, issuer, subject)
	if err != nil {
		return app.PersonalEcosystem{}, err
	}
	rows, err := p.Pool.Query(ctx, `
		SELECT p.id::text, p.name, e.enterprise_id::text, e.name
		FROM ecosystem.personal_ecosystems p
		LEFT JOIN ecosystem.owned_enterprises e ON e.ecosystem_id = p.id
		WHERE p.issuer = $1 AND p.subject = $2
		ORDER BY e.name, e.enterprise_id`, issuer, subject)
	if err != nil {
		return app.PersonalEcosystem{}, err
	}
	defer rows.Close()
	result := app.PersonalEcosystem{Enterprises: []app.Enterprise{}}
	for rows.Next() {
		var id, name *string
		if err := rows.Scan(&result.ID, &result.Name, &id, &name); err != nil {
			return app.PersonalEcosystem{}, err
		}
		if id != nil && name != nil {
			result.Enterprises = append(result.Enterprises, app.Enterprise{ID: *id, Name: *name})
		}
	}
	return result, rows.Err()
}

func (p PersonalEcosystems) Completed(ctx context.Context, issuer, subject string) (bool, error) {
	var completed bool
	err := p.Pool.QueryRow(ctx, `SELECT EXISTS (
		SELECT 1 FROM ecosystem.personal_ecosystems WHERE issuer=$1 AND subject=$2 AND name IS NOT NULL
	)`, issuer, subject).Scan(&completed)
	return completed, err
}

func (p PersonalEcosystems) LoadName(ctx context.Context, issuer, subject string) (*string, error) {
	var name *string
	err := p.Pool.QueryRow(ctx, `SELECT (
		SELECT name FROM ecosystem.personal_ecosystems WHERE issuer=$1 AND subject=$2
	)`, issuer, subject).Scan(&name)
	return name, err
}

func (p PersonalEcosystems) SaveName(ctx context.Context, issuer, subject, name string) error {
	_, err := p.Pool.Exec(ctx, `
		INSERT INTO ecosystem.personal_ecosystems (issuer, subject, name) VALUES ($1, $2, $3)
		ON CONFLICT (issuer, subject) DO UPDATE SET name = EXCLUDED.name`, issuer, subject, name)
	return err
}
