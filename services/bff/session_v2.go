package main

import (
	"errors"
	"net/http"

	"neiroot/internal/contracts"
	"neiroot/internal/platform"
	"neiroot/internal/platform/identity"
)

// This browser-session marker has no credentials. It distinguishes a returning
// guest after the 8-hour cookie expires from a first visit or explicit logout.
const signedInMarker = "__Host-neiroot-signed-in"
const remainingHeader = "X-Neiroot-Session-Remaining-Ms"

func (s *server) sessionV2(verify identity.VerifyToken) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		v, err := s.getSession(w, r)
		if err != nil {
			var problem *platform.Error
			if errors.As(err, &problem) && problem.Status == http.StatusUnauthorized {
				_, markerErr := r.Cookie(signedInMarker)
				_, sessionErr := r.Cookie("__Host-neiroot")
				if markerErr == nil || sessionErr == nil {
					w.Header().Set(remainingHeader, "0")
				}
				platform.JSON(w, http.StatusOK, contracts.GuestSession{Authenticated: contracts.False})
				return
			}
			platform.WriteError(w, r, err)
			return
		}
		p, err := verify(r.Context(), v.Access)
		if err != nil {
			platform.WriteError(w, r, platform.Fail(http.StatusServiceUnavailable, "identity_unavailable", "Не удалось подтвердить сессию. Попробуйте ещё раз."))
			return
		}
		if _, err := r.Cookie(signedInMarker); err != nil {
			cookie(w, signedInMarker, "1", 0)
		}
		writeRemaining(w, v)
		platform.JSON(w, http.StatusOK, contracts.AuthenticatedSessionV2{
			Authenticated: true, CSRFToken: v.CSRF, Subject: p.Subject,
			FullName: p.FullName, FirstName: p.FirstName, LastName: p.LastName, Phone: p.Phone, Email: p.Email,
		})
	}
}
