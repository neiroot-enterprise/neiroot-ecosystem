package main

import (
	"context"
	"io/fs"
	urlpkg "net/url"
	"os"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/stdlib"
	"github.com/pressly/goose/v3"
	"neiroot/internal/platform"
)

// Exercise both meanings of version 11 on disposable databases.
func TestRegistryProfileUpgrade(t *testing.T) {
	url := os.Getenv("ENTERPRISE_TEST_PROVISION_URL")
	if url == "" {
		t.Skip("requires disposable PostgreSQL with core_app")
	}
	ctx := context.Background()
	admin, err := pgx.Connect(ctx, url)
	if err != nil {
		t.Fatal(err)
	}
	defer admin.Close(ctx)
	for _, variant := range []string{"work11", "photo11", "photo13"} {
		t.Run(variant, func(t *testing.T) {
			name := "registry_test_" + strings.ReplaceAll(platform.UUID(), "-", "")
			if _, err := admin.Exec(ctx, "CREATE DATABASE "+name); err != nil {
				t.Fatal(err)
			}
			defer func() {
				if _, err := admin.Exec(ctx, "DROP DATABASE "+name); err != nil {
					t.Error(err)
				}
			}()
			cfg := admin.Config().Copy()
			cfg.Database = name
			db := stdlib.OpenDB(*cfg)
			defer db.Close()
			files, err := fs.Sub(migrations, "migrations")
			if err != nil {
				t.Fatal(err)
			}
			g, err := goose.NewProvider(goose.DialectPostgres, db, files)
			if err != nil {
				t.Fatal(err)
			}
			version := map[string]int64{"work11": 10, "photo11": 11, "photo13": 13}[variant]
			if _, err = g.UpTo(ctx, version); err != nil {
				t.Fatal(err)
			}
			exec := func(query string) {
				t.Helper()
				if _, err := db.ExecContext(ctx, query); err != nil {
					t.Fatal(err)
				}
			}
			exec("INSERT INTO ecosystem.personal_ecosystems(issuer,subject) VALUES ('test','test')")
			if variant == "work11" {
				exec("ALTER TABLE ecosystem.personal_ecosystems ADD COLUMN work_profile jsonb")
				exec("INSERT INTO goose_db_version(version_id,is_applied) VALUES (11,true)")
				exec(`UPDATE ecosystem.personal_ecosystems SET work_profile='{"confirmed":true}'`)
			} else {
				exec("UPDATE ecosystem.personal_ecosystems SET profile_photo='test'")
				if variant == "photo13" {
					exec("INSERT INTO ecosystem.profile_photo_sources SELECT id,'test','image/jpeg',2,1,1 FROM ecosystem.personal_ecosystems")
				}
			}
			// ConnString retains the original database, so specify the generated database explicitly.
			u, err := urlpkg.Parse(url)
			if err != nil {
				t.Fatal(err)
			}
			u.Path = "/" + name
			for range 2 {
				if err = migrateRegistry(ctx, u.String()); err != nil {
					t.Fatal(err)
				}
			}
			var profile, photo string
			var sources int
			err = db.QueryRowContext(ctx, `SELECT coalesce(work_profile->>'confirmed',''),coalesce(profile_photo,''),(SELECT count(*) FROM ecosystem.profile_photo_sources WHERE zoom=2 AND image_bytes='test') FROM ecosystem.personal_ecosystems WHERE profile_photo_preview IS NULL`).Scan(&profile, &photo, &sources)
			if err != nil {
				t.Fatal(err)
			}
			if variant == "work11" && profile != "true" || variant != "work11" && photo != "test" || variant == "photo13" && sources != 1 {
				t.Fatal("profile data changed")
			}
		})
	}
}
