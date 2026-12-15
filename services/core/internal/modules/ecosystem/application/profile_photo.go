package application

import (
	"bytes"
	"context"
	"encoding/base64"
	"errors"
	"image"
	"image/jpeg"
	_ "image/png"
	"math"

	_ "golang.org/x/image/webp"
)

var ErrInvalidPhoto = errors.New("invalid profile photo")

const MaxProfilePhotoBody = 14200000
const maxSourceBytes = 10 * 1024 * 1024
const maxSourcePixels = 40_000_000

type PhotoCrop struct {
	Zoom, X, Y float64
}

type PhotoSource struct {
	Bytes     []byte
	MediaType string
	Crop      PhotoCrop
}

func decodePhotoSource(encoded string, crop PhotoCrop) (*PhotoSource, error) {
	if len(encoded) > base64.StdEncoding.EncodedLen(maxSourceBytes) {
		return nil, ErrInvalidPhoto
	}
	raw, err := base64.StdEncoding.Strict().DecodeString(encoded)
	if err != nil || len(raw) > maxSourceBytes {
		return nil, ErrInvalidPhoto
	}
	cfg, format, err := image.DecodeConfig(bytes.NewReader(raw))
	if err != nil || cfg.Width < 1 || cfg.Height < 1 || cfg.Width > maxSourcePixels/cfg.Height {
		return nil, ErrInvalidPhoto
	}
	switch format {
	case "jpeg", "png", "webp":
	default:
		return nil, ErrInvalidPhoto
	}
	if !(crop.Zoom >= 1 && crop.Zoom <= 5) || math.IsNaN(crop.X) || math.IsNaN(crop.Y) {
		return nil, ErrInvalidPhoto
	}
	// The crop offsets are expressed in CSS pixels relative to the 192 px editor frame.
	// Use a symmetric bound because a JPEG's EXIF orientation can swap width and height.
	maxOffset := 96 * (float64(max(cfg.Width, cfg.Height))/float64(min(cfg.Width, cfg.Height))*crop.Zoom - 1)
	if math.Abs(crop.X) > maxOffset+1 || math.Abs(crop.Y) > maxOffset+1 {
		return nil, ErrInvalidPhoto
	}
	return &PhotoSource{Bytes: raw, MediaType: "image/" + format, Crop: crop}, nil
}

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

func (s PersonalEcosystemService) SetPhoto(ctx context.Context, issuer, subject, photo, preview, original string, crop *PhotoCrop) (string, error) {
	if (photo == "" && (preview != "" || original != "")) || (original != "") != (crop != nil) {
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
	var source *PhotoSource
	if crop != nil {
		source, err = decodePhotoSource(original, *crop)
		if err != nil {
			return "", err
		}
	}
	if err := s.Store.SavePhoto(ctx, issuer, subject, photo, preview, source); err != nil {
		return "", err
	}
	return photo, nil
}

func (s PersonalEcosystemService) PhotoSource(ctx context.Context, issuer, subject string) (*PhotoSource, error) {
	return s.Store.LoadPhotoSource(ctx, issuer, subject)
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
