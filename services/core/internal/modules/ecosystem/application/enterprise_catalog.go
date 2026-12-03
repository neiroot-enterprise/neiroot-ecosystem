package application

import (
	"context"
	"errors"
)

var ErrWorkspaceNotFound = errors.New("enterprise workspace not found")

type EnterpriseCatalogs interface {
	PersonalCatalog(ctx context.Context, issuer, subject string) (CatalogService, string, error)
	WithinWorkspace(ctx context.Context, issuer, subject, enterpriseID string, allowRegistryFallback bool, use func(CatalogService) error) error
}

type EnterpriseCatalogService struct{ Catalogs EnterpriseCatalogs }

func (s EnterpriseCatalogService) Personal(ctx context.Context, issuer string, command CatalogCommand) (any, error) {
	catalog, tenant, err := s.Catalogs.PersonalCatalog(ctx, issuer, command.Subject)
	if err != nil {
		return nil, err
	}
	command.Tenant = tenant
	return catalog.Execute(ctx, command)
}

func (s EnterpriseCatalogService) Workspace(ctx context.Context, issuer string, command CatalogCommand) (any, error) {
	command.Tenant = command.BusinessID
	allowRegistryFallback := command.Kind == "businesses" && command.Action == "get" ||
		command.Kind == "departments" && (command.Action == "get" || command.Action == "tree")
	var result any
	err := s.Catalogs.WithinWorkspace(ctx, issuer, command.Subject, command.BusinessID, allowRegistryFallback, func(catalog CatalogService) error {
		var err error
		result, err = catalog.Execute(ctx, command)
		return err
	})
	return result, err
}
