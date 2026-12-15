package application

import (
	"context"
	"crypto/sha256"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"neiroot/internal/contracts"
	"neiroot/internal/platform"
)

type EnterpriseRestore struct {
	Tx       Transactions
	Registry func(context.Context, string, string, string, func(bool, string) (bool, error)) error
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
	err := service.Registry(ctx, tenant, issuer, actor, func(archived bool, epoch string) (bool, error) {
		activate := false
		err := service.Tx.Within(ctx, tenant, func(ctx context.Context) error {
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
			var receipt enterpriseRestoreReceipt
			if confirm {
				found, err := service.Work.ReadEmploymentCommand(ctx, tenant, actor, key, fp, &receipt)
				if err != nil {
					return err
				}
				if found {
					activate = archived && receipt.Epoch == epoch
					return nil
				}
			}
			if !archived {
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
			data, _ := json.Marshal([]any{tenant, epoch, facts, periods, roles})
			digest := sha256.Sum256(data)
			consequences := []string{"Возврат прежних полномочий сохранит роли и назначения.", "Базовый доступ сохранит периоды работы, завершит назначения и снимет дополнительные роли. Назначения потребуется вернуть вручную."}
			preview = contracts.WorkPreview{Version: int(binary.BigEndian.Uint64(digest[:8])>>12) + 1, AllowedActions: []string{"resume", "basic"}, Consequences: &consequences}
			if !confirm {
				return nil
			}
			if choice.Version != preview.Version {
				return platform.Fail(409, "preview_changed", "Данные изменились. Повторите предпросмотр.")
			}
			receipt.Epoch = epoch
			if choice.Mode == "basic" {
				receipt.AssignmentHistory = json.RawMessage(facts)
				if err := service.Work.EndEnterpriseAssignments(ctx, tenant); err != nil {
					return err
				}
				if err := service.Roles.ResetEnterpriseRoles(ctx, tenant, periods); err != nil {
					return err
				}
			}
			activate = true
			return service.Work.SaveEmploymentCommand(ctx, tenant, actor, key, "enterprise_restore", fp, receipt)
		})
		return activate, err
	})
	return preview, err
}
