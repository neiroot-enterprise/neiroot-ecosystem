package identity

import (
	"context"
	"errors"
	"github.com/coreos/go-oidc/v3/oidc"
	"neiroot/internal/platform"
	"neiroot/internal/security"
	"net/http"
	"strings"
	"time"
)

type Principal = security.Principal
type principalKey struct{}

func Current(ctx context.Context) Principal { p, _ := ctx.Value(principalKey{}).(Principal); return p }

type VerifyToken func(context.Context, string) (Principal, error)

func NewVerifier(issuer, internalURL, audience string) VerifyToken {
	keys := oidc.NewRemoteKeySet(oidc.ClientContext(context.Background(), &http.Client{Timeout: 10 * time.Second}), internalURL+"/protocol/openid-connect/certs")
	verifier := oidc.NewVerifier(issuer, keys, &oidc.Config{ClientID: audience})
	return func(ctx context.Context, raw string) (Principal, error) {
		token, err := verifier.Verify(ctx, raw)
		if err != nil {
			return Principal{}, err
		}
		var claims struct {
			LastName   string `json:"family_name"`
			FirstName  string `json:"given_name"`
			MiddleName string `json:"middle_name"`
			FullName   string `json:"full_name"`
			Phone      string `json:"preferred_username"`
			Email      string `json:"email"`
		}
		if err := token.Claims(&claims); err != nil {
			return Principal{}, err
		}
		if token.Subject == "" {
			return Principal{}, errors.New("missing token subject")
		}
		return Principal{LastName: claims.LastName, FirstName: claims.FirstName, MiddleName: claims.MiddleName, Subject: token.Subject, FullName: claims.FullName, Phone: claims.Phone, Email: strings.ToLower(claims.Email)}, nil
	}
}

func Auth(issuer, internalURL, audience string) func(http.Handler) http.Handler {
	verify := NewVerifier(issuer, internalURL, audience)
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			raw := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
			p, err := verify(r.Context(), raw)
			if err != nil {
				platform.WriteError(w, r, platform.Fail(401, "unauthenticated", "Войдите в аккаунт."))
				return
			}
			next.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), principalKey{}, p)))
		})
	}
}
