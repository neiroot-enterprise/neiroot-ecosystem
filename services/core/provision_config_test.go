package main

import (
	"os"
	"path/filepath"
	"testing"
)

func TestEnterpriseProvisionURL(t *testing.T) {
	dir := t.TempDir()
	file := filepath.Join(dir, "url")
	if err := os.WriteFile(file, []byte("from-volume\n"), 0600); err != nil {
		t.Fatal(err)
	}
	empty := filepath.Join(dir, "empty")
	if err := os.WriteFile(empty, []byte("\n"), 0600); err != nil {
		t.Fatal(err)
	}
	missing := filepath.Join(dir, "missing")
	for _, tc := range []struct {
		name, url, file, want string
		fail                  bool
	}{
		{"explicit wins", "configured", missing, "configured", false},
		{"compose volume", "", file, "from-volume", false},
		{"missing volume", "", missing, "", true},
		{"empty volume", "", empty, "", true},
		{"optional outside compose", "", "", "", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got, err := enterpriseProvisionURL(tc.url, tc.file)
			if got != tc.want || (err != nil) != tc.fail {
				t.Fatalf("unexpected provisioning configuration, error %v", err)
			}
		})
	}
}
