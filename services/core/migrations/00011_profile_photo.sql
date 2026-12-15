-- +goose Up
ALTER TABLE ecosystem.personal_ecosystems ADD COLUMN profile_photo text
    CHECK (length(profile_photo) <= 32000);

-- +goose Down
ALTER TABLE ecosystem.personal_ecosystems DROP COLUMN profile_photo;
