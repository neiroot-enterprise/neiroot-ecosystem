package application

import (
	"context"
	"crypto/sha256"
	"encoding/binary"
	"encoding/json"
	"neiroot/internal/contracts"
	"neiroot/internal/platform"
)

type PolicyStore interface {
	WorkPolicy(context.Context, string, string, string) (contracts.WorkPolicy, error)
	SetWorkPolicy(context.Context, string, string, string, []contracts.WorkPermission) error
}

type PolicyEditor struct {
	Store PolicyStore
	// Called inside the workspace transaction after catalog and access locks.
	Assignments func(context.Context, string, string, string) (string, error)
	Commands    interface {
		ReadEmploymentCommand(context.Context, string, string, string, string, any) (bool, error)
		SaveEmploymentCommand(context.Context, string, string, string, string, string, any) error
	}
}

func policyVersion(p contracts.WorkPolicy, id, assignments string) int {
	data, _ := json.Marshal([]any{p, id, assignments})
	sum := sha256.Sum256(data)
	return int(binary.BigEndian.Uint64(sum[:8])>>12) + 1
}

func (e PolicyEditor) Execute(ctx context.Context, tenant, actor, kind, id, key string, change *contracts.WorkPermissionChange) (contracts.WorkPolicy, error) {
	var result contracts.WorkPolicy
	assignments, err := e.Assignments(ctx, tenant, kind, id)
	if err != nil {
		return result, err
	}
	current, err := e.Store.WorkPolicy(ctx, tenant, kind, id)
	if err != nil {
		return result, err
	}
	current.Version = policyVersion(current, id, assignments)
	if change == nil {
		return current, nil
	}
	if len(key) < 16 || len(key) > 100 {
		return result, platform.Fail(400, "idempotency_required", "Необходим ключ повторной отправки.")
	}
	if change.Permissions == nil || change.PreviewVersion < 1 {
		return result, platform.Fail(422, "invalid_permissions", "Укажите полномочия и версию настроек.")
	}
	seen := map[contracts.WorkPermission]bool{}
	for _, permission := range change.Permissions {
		if !permission.Valid() || seen[permission] {
			return result, platform.Fail(422, "invalid_permissions", "Некорректный набор полномочий.")
		}
		seen[permission] = true
	}
	data, _ := json.Marshal(change)
	fingerprint := "work-policy:" + kind + ":" + id + ":" + string(data)
	found, err := e.Commands.ReadEmploymentCommand(ctx, tenant, actor, key, fingerprint, &result)
	if err != nil || found {
		return result, err
	}
	if change.PreviewVersion != current.Version {
		return result, platform.Fail(409, "preview_changed", "Настройки или назначения изменились. Обновите данные.")
	}
	if err = e.Store.SetWorkPolicy(ctx, tenant, kind, id, change.Permissions); err != nil {
		return result, err
	}
	result, err = e.Store.WorkPolicy(ctx, tenant, kind, id)
	if err != nil {
		return result, err
	}
	result.Version = policyVersion(result, id, assignments)
	return result, e.Commands.SaveEmploymentCommand(ctx, tenant, actor, key, "work_policy", fingerprint, result)
}
