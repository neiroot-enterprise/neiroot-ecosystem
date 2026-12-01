package main

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"neiroot/internal/contracts"
	"neiroot/internal/platform"
)

// The isolated Keycloak realm and running Core share the registry used by this test.
func TestEnterpriseCoreHTTP(t *testing.T) {
	base := os.Getenv("ENTERPRISE_TEST_CORE_URL")
	if base == "" {
		t.Skip("requires a running test Core and Keycloak")
	}
	issuer := os.Getenv("ENTERPRISE_TEST_ISSUER")
	client := http.Client{Timeout: 30 * time.Second}
	resp, err := client.PostForm(issuer+"/protocol/openid-connect/token", url.Values{
		"grant_type": {"password"}, "client_id": {os.Getenv("ENTERPRISE_TEST_CLIENT")},
		"username": {os.Getenv("ENTERPRISE_TEST_USER")}, "password": {os.Getenv("ENTERPRISE_TEST_PASSWORD")},
	})
	if err != nil {
		t.Fatal(err)
	}
	var token struct {
		Access string `json:"access_token"`
	}
	err = json.NewDecoder(resp.Body).Decode(&token)
	resp.Body.Close()
	if err != nil || resp.StatusCode != 200 || token.Access == "" {
		t.Fatalf("test login failed: HTTP %d", resp.StatusCode)
	}
	// Only the test fixture uses the claims to seed completed onboarding in the registry.
	parts := strings.Split(token.Access, ".")
	if len(parts) != 3 {
		t.Fatal("invalid fixture token")
	}
	payload, err := base64.RawURLEncoding.DecodeString(parts[1])
	var claims struct {
		Sub string
		Iss string
	}
	if err != nil || json.Unmarshal(payload, &claims) != nil || claims.Sub == "" || claims.Iss != issuer {
		t.Fatal("unexpected fixture identity")
	}
	ctx := t.Context()
	conn, err := pgx.Connect(ctx, os.Getenv("ENTERPRISE_TEST_REGISTRY_URL"))
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close(ctx)
	_, err = conn.Exec(ctx, `INSERT INTO ecosystem.personal_ecosystems(issuer,subject,name) VALUES($1,$2,NULL)
        ON CONFLICT(issuer,subject) DO UPDATE SET name=excluded.name`, issuer, claims.Sub)
	if err != nil {
		t.Fatal(err)
	}
	key := platform.UUID()
	post := func(bearer, name string, expected int) string {
		t.Helper()
		body, err := json.Marshal(contracts.CatalogNameInput{Name: name})
		if err != nil {
			t.Fatal(err)
		}
		req, err := http.NewRequestWithContext(ctx, http.MethodPost, base+"/api/v2/enterprises", bytes.NewReader(body))
		if err != nil {
			t.Fatal(err)
		}
		if bearer != "" {
			req.Header.Set("Authorization", "Bearer "+bearer)
		}
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Idempotency-Key", key)
		result, err := client.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer result.Body.Close()
		if result.StatusCode != expected {
			msg, _ := io.ReadAll(result.Body)
			t.Fatalf("HTTP %d, expected %d: %s", result.StatusCode, expected, msg)
		}
		if expected != 200 {
			return ""
		}
		var out contracts.CreatedEnterprise
		if err = json.NewDecoder(result.Body).Decode(&out); err != nil || out.Id == "" || out.Name != name {
			t.Fatalf("unexpected result: %+v", out)
		}
		return out.Id
	}
	post("", "HTTP A", 401)
	post(token.Access, "HTTP A", 403)
	if _, err = conn.Exec(ctx, "UPDATE ecosystem.personal_ecosystems SET name='HTTP fixture' WHERE issuer=$1 AND subject=$2", issuer, claims.Sub); err != nil {
		t.Fatal(err)
	}
	post(token.Access, " ", 422)
	id := post(token.Access, "HTTP A", 200)
	if id != post(token.Access, "HTTP A", 200) {
		t.Fatal("HTTP retry returned a different ID")
	}
	post(token.Access, "HTTP B", 409)
}
