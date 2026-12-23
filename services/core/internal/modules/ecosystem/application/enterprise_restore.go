package application

import (
	"context"
	"crypto/sha256"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"neiroot/internal/contracts"
	"neiroot/internal/platform"
	"neiroot/services/core/internal/modules/ecosystem/domain"
)

// RestoreRegistryEntry lives only within the locked registry transaction.
// Activate stages the name and archive flag until the workspace commit succeeds.
type RestoreRegistryEntry struct {
	Archived  bool
	Epoch     string
	NameTaken bool
	Activate  func() error
}

type EnterpriseRestore struct {
	Tx       Transactions
	Registry func(context.Context, string, string, string, *string, func(RestoreRegistryEntry) error) error
	Work     interface {
		CatalogLock(context.Context, string, string, bool) error
		Owns(context.Context, string, string, string) (bool, error)
		ReadEmploymentCommand(context.Context, string, string, string, string, any) (bool, error)
		SaveEmploymentCommand(context.Context, string, string, string, string, string, any) error
		LockEmploymentFacts(context.Context) error
		LockRestoreMembers(context.Context) error
		EnterpriseRestoreFacts(context.Context, string) (string, []string, error)
		EndEnterpriseAssignments(context.Context, string) error
	}
	Roles interface {
		LockWorkAccess(context.Context) error
		EnterpriseRoleFacts(context.Context, string, []string) (string, error)
		ResetEnterpriseRoles(context.Context, string, []string) error
	}
}
type enterpriseRestoreReceipt struct {
	Epoch string
	// Preserve the pre-reset assignment history, including legacy department links.
	AssignmentHistory json.RawMessage
}

func (service EnterpriseRestore) Execute(ctx context.Context, tenant, issuer, actor, key string, choice contracts.WorkEnterpriseRestore, confirm bool) (contracts.WorkPreview, error) {
	var preview contracts.WorkPreview
	if choice.Name != nil {
		name, err := domain.EnterpriseName(*choice.Name)
		if err != nil {
			return preview, platform.Fail(422, "invalid_name", err.Error())
		}
		choice.Name = &name
	}
	err := service.Registry(ctx, tenant, issuer, actor, choice.Name, func(entry RestoreRegistryEntry) error {
		return service.Tx.Within(ctx, tenant, func(ctx context.Context) error {
			if err := service.Work.CatalogLock(ctx, tenant, "", true); err != nil {
				return err
			}
			owner, err := service.Work.Owns(ctx, tenant, issuer, actor)
			if err != nil {
				return err
			}
			if !owner {
				return platform.Fail(403, "forbidden", "Восстановить предприятие может только владелец.")
			}
			fp := fmt.Sprintf("enterprise-restore:%s:%d", choice.Mode, choice.Version)
			if choice.Name != nil {
				fp += fmt.Sprintf(":%x", sha256.Sum256([]byte(*choice.Name)))
			}
			var receipt enterpriseRestoreReceipt
			if confirm {
				found, err := service.Work.ReadEmploymentCommand(ctx, tenant, actor, key, fp, &receipt)
				if err != nil {
					return err
				}
				if found {
					if entry.Archived && receipt.Epoch == entry.Epoch {
						return entry.Activate()
					}
					return nil
				}
			}
			if !entry.Archived {
				return platform.Fail(409, "not_archived", "Предприятие уже действует.")
			}
			if err := service.Work.LockEmploymentFacts(ctx); err != nil {
				return err
			}
			if err := service.Work.LockRestoreMembers(ctx); err != nil {
				return err
			}
			if err := service.Roles.LockWorkAccess(ctx); err != nil {
				return err
			}
			facts, periods, err := service.Work.EnterpriseRestoreFacts(ctx, tenant)
			if err != nil {
				return err
			}
			roles, err := service.Roles.EnterpriseRoleFacts(ctx, tenant, periods)
			if err != nil {
				return err
			}
			data, _ := json.Marshal([]any{tenant, entry.Epoch, facts, periods, roles})
			digest := sha256.Sum256(data)
			consequences := []string{"Возврат прежних полномочий сохранит роли и назначения.", "Базовый доступ сохранит периоды работы, завершит назначения и снимет дополнительные роли. Назначения потребуется вернуть вручную."}
			preview = contracts.WorkPreview{EnterpriseNameTaken: &entry.NameTaken, Version: int(binary.BigEndian.Uint64(digest[:8])>>12) + 1, AllowedActions: []string{"resume", "basic"}, Consequences: &consequences}
			if !confirm {
				return nil
			}
			if choice.Version != preview.Version {
				return platform.Fail(409, "preview_changed", "Данные изменились. Повторите предпросмотр.")
			}
			// Claim the name before committing any changes in the workspace.
			if err := entry.Activate(); err != nil {
				return err
			}
			receipt.Epoch = entry.Epoch
			if choice.Mode == "basic" {
				receipt.AssignmentHistory = json.RawMessage(facts)
				if err := service.Work.EndEnterpriseAssignments(ctx, tenant); err != nil {
					return err
				}
				if err := service.Roles.ResetEnterpriseRoles(ctx, tenant, periods); err != nil {
					return err
				}
			}

			return service.Work.SaveEmploymentCommand(ctx, tenant, actor, key, "enterprise_restore", fp, receipt)
		})
	})
	return preview, err
}
