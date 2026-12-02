package application

import (
	"context"
	"errors"

	"neiroot/services/core/internal/modules/settings/domain"
)

var (
	ErrNavigationOnboardingRequired = errors.New("personal onboarding is incomplete")
	ErrUnknownNavigationModule      = errors.New("unknown navigation module")
	ErrInvalidNavigationOrder       = errors.New("invalid navigation order")
)

type AccountNavigationRepository interface {
	Read(ctx context.Context, issuer, subject string) (map[string][]string, error)
	Save(ctx context.Context, issuer, subject, list string, items []string) error
}

type PersonalOnboarding interface {
	Completed(ctx context.Context, issuer, subject string) (bool, error)
}

type AccountNavigationService struct {
	Repo       AccountNavigationRepository
	Onboarding PersonalOnboarding
}

func (s AccountNavigationService) requireOnboarding(ctx context.Context, issuer, subject string) error {
	completed, err := s.Onboarding.Completed(ctx, issuer, subject)
	if err != nil {
		return err
	}
	if !completed {
		return ErrNavigationOnboardingRequired
	}
	return nil
}

func (s AccountNavigationService) Read(ctx context.Context, issuer, subject string) (domain.Navigation, error) {
	if err := s.requireOnboarding(ctx, issuer, subject); err != nil {
		return domain.Navigation{}, err
	}
	saved, err := s.Repo.Read(ctx, issuer, subject)
	if err != nil {
		return domain.Navigation{}, err
	}
	return domain.AccountNavigationDefaults().WithSavedOrders(saved), nil
}

func (s AccountNavigationService) Save(ctx context.Context, issuer, subject, module string, items []string) ([]string, error) {
	if err := s.requireOnboarding(ctx, issuer, subject); err != nil {
		return nil, err
	}
	defaults := domain.AccountNavigationDefaults()
	available, list := defaults.Modules, "modules"
	if module != "" {
		sections, ok := defaults.Sections[module]
		if !ok {
			return nil, ErrUnknownNavigationModule
		}
		available, list = sections, "sections:"+module
	}
	if domain.ValidateNavigationOrder(items, available) != nil {
		return nil, ErrInvalidNavigationOrder
	}
	order := domain.CompleteNavigationOrder(items, available)
	return order, s.Repo.Save(ctx, issuer, subject, list, order)
}
