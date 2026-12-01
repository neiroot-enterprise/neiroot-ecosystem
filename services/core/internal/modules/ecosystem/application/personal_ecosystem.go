package application

import (
	"context"
	"errors"
	"strings"
	"unicode/utf8"
)

var ErrInvalidPersonalEcosystemName = errors.New("invalid personal ecosystem name")

type PersonalEcosystem struct {
	ID          string
	Name        *string
	Enterprises []Enterprise
}

type PersonalEcosystemStore interface {
	Load(ctx context.Context, issuer, subject string) (PersonalEcosystem, error)
	SaveName(ctx context.Context, issuer, subject, name string) error
}

type PersonalEcosystemService struct {
	Store PersonalEcosystemStore
}

func (s PersonalEcosystemService) Get(ctx context.Context, issuer, subject string) (PersonalEcosystem, error) {
	return s.Store.Load(ctx, issuer, subject)
}

func (s PersonalEcosystemService) SetName(ctx context.Context, issuer, subject, input string) error {
	name := strings.TrimSpace(input)
	if name == "" || utf8.RuneCountInString(name) > 120 || strings.ContainsRune(name, 0) {
		return ErrInvalidPersonalEcosystemName
	}
	return s.Store.SaveName(ctx, issuer, subject, name)
}
