package domain

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"net/mail"
	"strings"
	"time"
)

type Employee struct {
	LastName, FirstName, MiddleName                                            string
	ID, TenantID, FullName, Phone, Email, Subject, AccessState, IdempotencyKey string
	RequestFingerprint                                                         string
	CreatedAt                                                                  time.Time
}

func (e Employee) Validate() error {
	if strings.TrimSpace(e.FullName) == "" || len([]rune(e.FullName)) > 200 {
		return errors.New("invalid_name")
	}
	for _, part := range []string{e.LastName, e.FirstName, e.MiddleName} {
		if len([]rune(part)) > 200 {
			return errors.New("invalid_name")
		}
	}
	email, err := mail.ParseAddress(e.Email)
	if err != nil || email.Address != e.Email || len(e.Email) > 254 {
		return errors.New("invalid_email")
	}
	if len(e.Phone) < 9 || len(e.Phone) > 16 || !strings.HasPrefix(e.Phone, "+") {
		return errors.New("invalid_phone")
	}
	return nil
}

// CreationFingerprint keeps the idempotency key tied to the original input
// even after the invitee corrects the working profile.
func (e Employee) CreationFingerprint(modeAndRole string) string {
	digest := sha256.New()
	for _, value := range []string{e.LastName, e.FirstName, e.MiddleName, e.Phone, e.Email} {
		fmt.Fprintf(digest, "%d:%s", len(value), value)
	}
	return modeAndRole + ":" + hex.EncodeToString(digest.Sum(nil))
}

func (e Employee) SameProfile(other Employee) bool {
	return e.LastName == other.LastName && e.FirstName == other.FirstName && e.MiddleName == other.MiddleName &&
		e.Phone == other.Phone && e.Email == other.Email
}
