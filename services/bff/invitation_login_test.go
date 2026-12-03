package main

import (
	"crypto/aes"
	"crypto/cipher"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestInvitationLoginRestoresOnlyMatchingFlow(t *testing.T) {
	block, err := aes.NewCipher(make([]byte, 32))
	if err != nil {
		t.Fatal(err)
	}
	aead, err := cipher.NewGCM(block)
	if err != nil {
		t.Fatal(err)
	}
	s := &server{Cipher: aead}
	a, b := strings.Repeat("a", 64), strings.Repeat("b", 64)
	token := strings.Repeat("c", 64)
	enterprise := "11111111-1111-4111-8111-111111111111"
	body := `{"enterpriseId":"` + enterprise + `","token":"` + token + `"}`
	start := httptest.NewRequest(http.MethodPost, "/api/auth/login", strings.NewReader(body))
	start.Header.Set("Content-Type", "application/json")
	path, err := invitationReturnPath(httptest.NewRecorder(), start)
	if err != nil || path != "/invite#enterpriseId="+enterprise+"&token="+token {
		t.Fatalf("unexpected invitation return path: %v", err)
	}
	flowValue := s.invitationFlowValue(a, path)
	if strings.Contains(flowValue, token) {
		t.Fatal("invitation token stored in plaintext")
	}
	callback := httptest.NewRequest(http.MethodGet, "/api/auth/callback", nil)
	callback.AddCookie(&http.Cookie{Name: flowCookieName(a), Value: flowValue})
	suffix := strings.TrimPrefix(flowValue, a)
	callback.AddCookie(&http.Cookie{Name: flowCookieName(b), Value: b + suffix})
	if name, ok := matchingFlowCookie(callback, a); !ok || s.restoreInvitationPath(callback, a, name, "/invite") != path {
		t.Fatal("matching OAuth flow lost the invitation")
	}
	if s.restoreInvitationPath(callback, b, flowCookieName(b), "/invite") != "/invite" {
		t.Fatal("another OAuth flow recovered the invitation")
	}
	if s.restoreInvitationPath(callback, a, flowCookieName(a), "/") != "/" {
		t.Fatal("ordinary login changed its return path")
	}
}
