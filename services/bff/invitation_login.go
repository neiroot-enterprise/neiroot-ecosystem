package main

import (
	"encoding/base64"
	"encoding/hex"
	"net/http"
	"strings"

	"github.com/google/uuid"

	"neiroot/internal/contracts"
	"neiroot/internal/platform"
)

func invitationReturnPath(w http.ResponseWriter, r *http.Request) (string, error) {
	var input contracts.InvitationLoginInput
	if err := platform.Decode(w, r, &input); err != nil {
		return "", err
	}
	token := input.Token
	enterprise, err := uuid.Parse(input.EnterpriseID)
	if err != nil || len(token) != 64 {
		return "", platform.Fail(400, "invalid_invitation", "Откройте исходную ссылку приглашения.")
	}
	if _, err := hex.DecodeString(token); err != nil {
		return "", platform.Fail(400, "invalid_invitation", "Откройте исходную ссылку приглашения.")
	}
	return platform.EmployeeInvitationURL("", true, enterprise.String(), token), nil
}

func (s *server) invitationFlowValue(state, path string) string {
	return state + "." + base64.RawURLEncoding.EncodeToString(s.encrypt(state+path))
}

func (s *server) restoreInvitationPath(r *http.Request, state, flowName, returnTo string) string {
	if returnTo != "/invite" || flowName != flowCookieName(state) {
		return returnTo
	}
	c, err := r.Cookie(flowName)
	if err != nil {
		return returnTo
	}
	_, data, found := strings.Cut(c.Value, ".")
	if !found {
		return returnTo
	}
	encrypted, err := base64.RawURLEncoding.DecodeString(data)
	if err != nil {
		return returnTo
	}
	plain, err := s.decrypt(encrypted)
	path, matched := strings.CutPrefix(plain, state)
	if err != nil || !matched || !strings.HasPrefix(path, "/invite#") {
		return returnTo
	}
	return path
}

// Only a local, canonical event route can survive the sign-in round trip.
func loginDestination(path string) string {
	if path == "/invite" {
		return path
	}
	const prefix = "/account/notifications/invitation-declined/"
	rest, ok := strings.CutPrefix(path, prefix)
	if ok {
		tenant, event, ok := strings.Cut(rest, "/")
		if ok {
			t, e1 := uuid.Parse(tenant)
			i, e2 := uuid.Parse(event)
			if e1 == nil && e2 == nil && tenant == t.String() && event == i.String() {
				return path
			}
		}
	}
	return "/"
}
