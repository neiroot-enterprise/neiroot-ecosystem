package main

import (
	"errors"
	"net/http"

	"neiroot/internal/contracts"
	"neiroot/internal/platform"
	"neiroot/internal/platform/identity"
)

func (s *server) sessionV2(verify identity.VerifyToken) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		v, err := s.getSession(w, r)
		if err != nil {
			var problem *platform.Error
			if errors.As(err, &problem) && problem.Status == http.StatusUnauthorized {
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
		platform.JSON(w, http.StatusOK, contracts.AuthenticatedSessionV2{
			Authenticated: true, CSRFToken: v.CSRF, Subject: p.Subject,
			FullName: p.FullName, FirstName: p.FirstName, LastName: p.LastName, Phone: p.Phone, Email: p.Email,
		})
	}
}
