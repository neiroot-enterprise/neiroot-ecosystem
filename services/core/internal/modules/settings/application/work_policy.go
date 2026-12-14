package application

import (
	"context"
	"crypto/sha256"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"neiroot/internal/contracts"
	"neiroot/internal/platform"
	"strings"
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

func (e PolicyEditor) current(ctx context.Context, tenant, kind, id string) (contracts.WorkPolicy, string, error) {
	assignments, err := e.Assignments(ctx, tenant, kind, id)
	if err != nil {
		return contracts.WorkPolicy{}, "", err
	}
	current, err := e.Store.WorkPolicy(ctx, tenant, kind, id)
	if err != nil {
		return contracts.WorkPolicy{}, "", err
	}
	current.Version = policyVersion(current, id, assignments)
	return current, assignments, nil
}

func (e PolicyEditor) Preview(ctx context.Context, tenant, kind, id string, permissions []contracts.WorkPermission) (contracts.WorkPreview, error) {
	var result contracts.WorkPreview
	if err := validatePermissions(permissions); err != nil {
		return result, err
	}
	current, assignments, err := e.current(ctx, tenant, kind, id)
	if err != nil {
		return result, err
	}
	count := 0
	if assignments != "" {
		count = strings.Count(assignments, ",") + 1
	}
	consequences := []string{fmt.Sprintf("Назначений, на которые распространяются эти настройки: %d.", count)}
	warnings := []string{"После сохранения новые настройки будут действовать для всех сотрудников с соответствующим назначением."}
	return contracts.WorkPreview{Version: current.Version, AllowedActions: []string{"save"}, Consequences: &consequences, Warnings: &warnings}, nil
}

func (e PolicyEditor) Execute(ctx context.Context, tenant, actor, kind, id, key string, change *contracts.WorkPermissionChange) (contracts.WorkPolicy, error) {
	var result contracts.WorkPolicy
	current, assignments, err := e.current(ctx, tenant, kind, id)
	if err != nil {
		return result, err
	}
	if change == nil {
		return current, nil
	}
	if len(key) < 16 || len(key) > 100 {
		return result, platform.Fail(400, "idempotency_required", "Необходим ключ повторной отправки.")
	}
	if change.Permissions == nil || change.PreviewVersion < 1 {
		return result, platform.Fail(422, "invalid_permissions", "Укажите полномочия и версию настроек.")
	}
	if err := validatePermissions(change.Permissions); err != nil {
		return result, err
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

func validatePermissions(permissions []contracts.WorkPermission) error {
	seen := map[contracts.WorkPermission]bool{}
	for _, permission := range permissions {
		if !permission.Valid() || seen[permission] {
			return platform.Fail(422, "invalid_permissions", "Некорректный набор полномочий.")
		}
		seen[permission] = true
	}
	return nil
}
