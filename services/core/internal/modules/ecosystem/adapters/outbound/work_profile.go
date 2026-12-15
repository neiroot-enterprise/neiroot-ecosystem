package outbound

import (
	"context"
	"github.com/jackc/pgx/v5"
	"neiroot/internal/platform"
	app "neiroot/services/core/internal/modules/ecosystem/application"
)

func (s EmployeeWorkspaces) Profiles(ctx context.Context, issuer string, subjects []string) (map[string]app.ProfileSettings, error) {
	rows, err := s.Registry.Pool.Query(ctx, "SELECT subject,work_profile FROM ecosystem.personal_ecosystems WHERE issuer=$1 AND subject=ANY($2) AND work_profile IS NOT NULL", issuer, subjects)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	profiles := map[string]app.ProfileSettings{}
	for rows.Next() {
		var subject string
		var p app.ProfileSettings
		if err := rows.Scan(&subject, &p); err != nil {
			return nil, err
		}
		profiles[subject] = p
	}
	return profiles, rows.Err()
}
func (s EmployeeWorkspaces) SaveProfile(ctx context.Context, issuer, subject string, p app.ProfileSettings) error {
	var id string
	err := s.Registry.Pool.QueryRow(ctx, `UPDATE ecosystem.personal_ecosystems SET work_profile=$3 WHERE issuer=$1 AND subject=$2 AND coalesce((work_profile->'Profile'->>'version')::integer,1)=$4 RETURNING id::text`, issuer, subject, p, *p.Profile.Version-1).Scan(&id)
	if err == pgx.ErrNoRows {
		return platform.Fail(409, "profile_changed", "Обновите профиль.")
	}
	return err
}
