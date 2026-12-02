package outbound

import (
	"context"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type AccountNavigationRepository struct{ Pool *pgxpool.Pool }

func (r AccountNavigationRepository) withinAccount(ctx context.Context, issuer, subject string, run func(pgx.Tx) error) error {
	return pgx.BeginFunc(ctx, r.Pool, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, "SELECT set_config('app.issuer',$1,true),set_config('app.subject',$2,true)", issuer, subject); err != nil {
			return err
		}
		return run(tx)
	})
}

func (r AccountNavigationRepository) Read(ctx context.Context, issuer, subject string) (map[string][]string, error) {
	result := make(map[string][]string)
	err := r.withinAccount(ctx, issuer, subject, func(tx pgx.Tx) error {
		rows, err := tx.Query(ctx, "SELECT list_id,items FROM settings.account_navigation_orders WHERE issuer=$1 AND subject=$2", issuer, subject)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var list string
			var items []string
			if err := rows.Scan(&list, &items); err != nil {
				return err
			}
			result[list] = items
		}
		return rows.Err()
	})
	return result, err
}

func (r AccountNavigationRepository) Save(ctx context.Context, issuer, subject, list string, items []string) error {
	return r.withinAccount(ctx, issuer, subject, func(tx pgx.Tx) error {
		_, err := tx.Exec(ctx, `INSERT INTO settings.account_navigation_orders (issuer,subject,list_id,items) VALUES ($1,$2,$3,$4)
			ON CONFLICT (issuer,subject,list_id) DO UPDATE SET items=excluded.items`, issuer, subject, list, items)
		return err
	})
}
