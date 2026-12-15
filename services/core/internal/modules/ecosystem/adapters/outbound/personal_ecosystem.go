package outbound

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"

	"github.com/jackc/pgx/v5/pgxpool"

	"neiroot/internal/platform/storage"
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
	result := app.PersonalEcosystem{Enterprises: []app.PersonalEnterprise{}}
	if err := p.Pool.QueryRow(ctx, `SELECT id::text,name FROM ecosystem.personal_ecosystems
		WHERE issuer=$1 AND subject=$2`, issuer, subject).Scan(&result.ID, &result.Name); err != nil {
		return result, err
	}
	db := storage.DB{Pool: p.Pool}
	err = db.Within(ctx, result.ID, func(ctx context.Context) error {
		rows, err := db.Q(ctx).Query(ctx, `SELECT enterprise_id::text,name,role FROM ecosystem.owned_enterprises
			WHERE ecosystem_id=$1
			UNION ALL
			SELECT r.id::text,r.name,p.role FROM ecosystem.enterprise_participations p
			JOIN ecosystem.enterprise_registry r ON r.id=p.enterprise_id
			WHERE p.ecosystem_id=$1 AND r.ecosystem_id<>$1 AND r.schema_version IS NOT NULL AND NOT r.archived
			ORDER BY 2,1`, result.ID)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var item app.PersonalEnterprise
			if err := rows.Scan(&item.ID, &item.Name, &item.Role); err != nil {
				return err
			}
			result.Enterprises = append(result.Enterprises, item)
		}
		return rows.Err()
	})
	return result, err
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

func (p PersonalEcosystems) SavePhoto(ctx context.Context, issuer, subject, photo, preview string, source *app.PhotoSource) error {
	return pgx.BeginFunc(ctx, p.Pool, func(tx pgx.Tx) error {
		var id string
		err := tx.QueryRow(ctx, `INSERT INTO ecosystem.personal_ecosystems(issuer,subject,profile_photo,profile_photo_preview)
			VALUES($1,$2,NULLIF($3,''),NULLIF($4,'')) ON CONFLICT(issuer,subject) DO UPDATE
			SET profile_photo=excluded.profile_photo, profile_photo_preview=excluded.profile_photo_preview
			RETURNING id::text`, issuer, subject, photo, preview).Scan(&id)
		if err != nil {
			return err
		}
		if source == nil {
			_, err = tx.Exec(ctx, "DELETE FROM ecosystem.profile_photo_sources WHERE ecosystem_id=$1", id)
			return err
		}
		_, err = tx.Exec(ctx, `INSERT INTO ecosystem.profile_photo_sources(ecosystem_id,image_bytes,media_type,zoom,crop_x,crop_y)
			VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(ecosystem_id) DO UPDATE
			SET image_bytes=excluded.image_bytes, media_type=excluded.media_type,
				zoom=excluded.zoom, crop_x=excluded.crop_x, crop_y=excluded.crop_y`,
			id, source.Bytes, source.MediaType, source.Crop.Zoom, source.Crop.X, source.Crop.Y)
		return err
	})
}

func (p PersonalEcosystems) LoadPhotoSource(ctx context.Context, issuer, subject string) (*app.PhotoSource, error) {
	var source app.PhotoSource
	err := p.Pool.QueryRow(ctx, `SELECT s.image_bytes,s.media_type,s.zoom,s.crop_x,s.crop_y
		FROM ecosystem.profile_photo_sources s JOIN ecosystem.personal_ecosystems p ON p.id=s.ecosystem_id
		WHERE p.issuer=$1 AND p.subject=$2`, issuer, subject).
		Scan(&source.Bytes, &source.MediaType, &source.Crop.Zoom, &source.Crop.X, &source.Crop.Y)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &source, nil
}

func (p PersonalEcosystems) LoadPhotos(ctx context.Context, issuer string, subjects []string) (map[string]string, error) {
	if len(subjects) == 0 {
		return nil, nil
	}
	rows, err := p.Pool.Query(ctx, `SELECT subject,profile_photo FROM ecosystem.personal_ecosystems
 WHERE issuer=$1 AND subject=ANY($2::text[]) AND profile_photo IS NOT NULL`, issuer, subjects)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	photos := make(map[string]string)
	for rows.Next() {
		var subject, photo string
		if err := rows.Scan(&subject, &photo); err != nil {
			return nil, err
		}
		photos[subject] = photo
	}
	return photos, rows.Err()
}

func (p PersonalEcosystems) LoadPhotoPreview(ctx context.Context, issuer, subject string) (string, error) {
	var preview string
	err := p.Pool.QueryRow(ctx, `SELECT coalesce((SELECT profile_photo_preview
		FROM ecosystem.personal_ecosystems WHERE issuer=$1 AND subject=$2),'')`, issuer, subject).Scan(&preview)
	return preview, err
}
