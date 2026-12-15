-- +goose Up
ALTER TABLE ecosystem.personal_ecosystems ADD COLUMN profile_photo_preview text
    CHECK (profile_photo_preview IS NULL OR (length(profile_photo_preview) <= 144000 AND profile_photo IS NOT NULL));

-- +goose Down
ALTER TABLE ecosystem.personal_ecosystems DROP COLUMN profile_photo_preview;
