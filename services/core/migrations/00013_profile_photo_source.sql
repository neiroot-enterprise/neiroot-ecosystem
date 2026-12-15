-- +goose Up
CREATE TABLE ecosystem.profile_photo_sources (
    ecosystem_id uuid PRIMARY KEY REFERENCES ecosystem.personal_ecosystems(id) ON DELETE CASCADE,
    image_bytes bytea NOT NULL CHECK (octet_length(image_bytes) BETWEEN 1 AND 10485760),
    media_type text NOT NULL CHECK (media_type IN ('image/jpeg', 'image/png', 'image/webp')),
    zoom double precision NOT NULL CHECK (zoom BETWEEN 1 AND 5),
    crop_x double precision NOT NULL,
    crop_y double precision NOT NULL
);
GRANT SELECT, INSERT, UPDATE, DELETE ON ecosystem.profile_photo_sources TO core_app;

-- +goose Down
DROP TABLE ecosystem.profile_photo_sources;
