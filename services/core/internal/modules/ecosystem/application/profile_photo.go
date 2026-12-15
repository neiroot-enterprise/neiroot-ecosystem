package application

import (
	"bytes"
	"context"
	"encoding/base64"
	"errors"
	"image/jpeg"
)

var ErrInvalidPhoto = errors.New("invalid profile photo")

const MaxProfilePhotoBody = 180000

func sanitizePhoto(photo string, size, legacySize, limit, quality int) (string, error) {
	if photo == "" {
		return "", nil
	}
	if len(photo) > limit {
		return "", ErrInvalidPhoto
	}
	raw, err := base64.StdEncoding.Strict().DecodeString(photo)
	if err != nil {
		return "", ErrInvalidPhoto
	}
	cfg, err := jpeg.DecodeConfig(bytes.NewReader(raw))
	if err != nil || cfg.Width != cfg.Height || (cfg.Width != size && cfg.Width != legacySize) {
		return "", ErrInvalidPhoto
	}
	img, err := jpeg.Decode(bytes.NewReader(raw))
	if err != nil {
		return "", ErrInvalidPhoto
	}
	// Strip metadata and trailing data before sharing the avatar.
	var out bytes.Buffer
	for ; quality >= 75; quality -= 5 {
		out.Reset()
		if err := jpeg.Encode(&out, img, &jpeg.Options{Quality: quality}); err != nil {
			return "", ErrInvalidPhoto
		}
		if base64.StdEncoding.EncodedLen(out.Len()) <= limit {
			return base64.StdEncoding.EncodeToString(out.Bytes()), nil
		}
	}
	return "", ErrInvalidPhoto
}

func (s PersonalEcosystemService) SetPhoto(ctx context.Context, issuer, subject, photo, preview string) (string, error) {
	if photo == "" && preview != "" {
		return "", ErrInvalidPhoto
	}
	photo, err := sanitizePhoto(photo, 160, 160, 32000, 82)
	if err != nil {
		return "", err
	}
	preview, err = sanitizePhoto(preview, 384, 320, 144000, 90)
	if err != nil {
		return "", err
	}
	if err := s.Store.SavePhoto(ctx, issuer, subject, photo, preview); err != nil {
		return "", err
	}
	return photo, nil
}

func (s PersonalEcosystemService) PhotoPreview(ctx context.Context, issuer, subject string) (string, error) {
	return s.Store.LoadPhotoPreview(ctx, issuer, subject)
}

func (s PersonalEcosystemService) Photos(ctx context.Context, issuer string, subjects []string) (map[string]string, error) {
	return s.Store.LoadPhotos(ctx, issuer, subjects)
}

type PhotoLookup func(context.Context, []string) (map[string]string, error)

func (lookup PhotoLookup) attach(ctx context.Context, employees []*Employee, subjects []string) error {
	if lookup == nil {
		return nil
	}
	ids := make([]string, 0, len(subjects))
	for _, id := range subjects {
		if id != "" {
			ids = append(ids, id)
		}
	}
	if len(ids) == 0 {
		return nil
	}
	photos, err := lookup(ctx, ids)
	if err != nil {
		return err
	}
	for i, e := range employees {
		e.Photo = photos[subjects[i]]
	}
	return nil
}
