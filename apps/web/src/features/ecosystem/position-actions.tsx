import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArchiveRestore, Plus, TextCursorInput } from "lucide-react";
import { api } from "@/shared/api/client";
import { Button } from "@/shared/ui/button";
import { ErrorMessage } from "@/shared/ui/components";
import { Input } from "@/shared/ui/input";
import { Dialog, DialogContent, DialogTitle, DialogDescription, DialogFooter } from "@/shared/ui/dialog";
import { EmployeeTooltip } from "./employee-tooltip";
import type { CatalogObject } from "./work-permissions";

const labels = {
  create: "Создать должность",
  update: "Переименовать должность",
  archive: "Переместить в архив",
  restore: "Восстановить из архива",
};
type Mode = keyof typeof labels;
function ArchiveDown() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <rect width="20" height="5" x="2" y="3" rx="1" />
      <path d="M4 8v11q0 2 2 2h2m12-13v11q0 2-2 2h-2M12 12v9m-3-3 3 3 3-3" />
    </svg>
  );
}
const icons = { create: Plus, update: TextCursorInput, archive: ArchiveDown, restore: ArchiveRestore };

export function PositionActions({
  enterprise,
  item,
  disabled,
  done,
}: {
  enterprise: string;
  item?: CatalogObject;
  disabled: boolean;
  done: (item: CatalogObject) => void;
}) {
  const client = useQueryClient();
  const [mode, setMode] = useState<Mode>();
  const [name, setName] = useState("");
  const [key, setKey] = useState("");
  const editing = mode === "create" || mode === "update";
  const mutation = useMutation({
    mutationFn: async () => {
      const path = "/api/v2/enterprises/" + enterprise + "/positions" + (item ? "/" + item.id : "");
      return api<CatalogObject>(editing ? path : path + "/" + mode, {
        method: mode === "update" ? "PATCH" : "POST",
        headers: { "Idempotency-Key": key },
        body: editing ? JSON.stringify({ name: name.trim() }) : undefined,
      });
    },
    onSuccess: async (result) => {
      await Promise.all([
        client.invalidateQueries({ queryKey: ["positions", enterprise] }),
        client.invalidateQueries({ queryKey: ["employee"] }),
        client.invalidateQueries({ queryKey: ["employees"] }),
      ]);
      setMode(undefined);
      done(result);
    },
  });
  const actions: Mode[] = !item ? ["create"] : item.archived ? ["restore"] : ["update", "archive"];
  return (
    <div className="flex shrink-0">
      {actions.map((action) => {
        const Icon = icons[action];
        return (
          <EmployeeTooltip key={action} side="bottom" label={labels[action]}>
            <Button
              variant={item ? "ghost" : "outline"}
              size="icon-sm"
              className="[&_svg]:size-5"
              aria-label={labels[action]}
              disabled={disabled}
              onClick={() => {
                mutation.reset();
                setName(item?.name ?? "");
                setKey(crypto.randomUUID());
                setMode(action);
              }}
            >
              <Icon />
            </Button>
          </EmployeeTooltip>
        );
      })}
      <Dialog
        open={!!mode}
        onOpenChange={(open) => {
          if (!open && !mutation.isPending) setMode(undefined);
        }}
      >
        {mode && (
          <DialogContent showCloseButton={editing}>
            <form
              className={editing ? "grid gap-4" : "grid gap-3 text-center"}
              onSubmit={(e) => {
                e.preventDefault();
                if (!mutation.isPending) mutation.mutate();
              }}
            >
              <DialogTitle>{labels[mode]}</DialogTitle>
              <DialogDescription>
                {editing
                  ? "Укажите название должности."
                  : mode === "archive"
                    ? "Должность «" + item?.name + "» станет недоступна для новых назначений."
                    : "Должность «" + item?.name + "» снова станет доступна для назначения."}
              </DialogDescription>
              {editing && (
                <Input
                  autoFocus
                  required
                  aria-label="Название должности"
                  placeholder="Название должности"
                  value={name}
                  disabled={mutation.isPending}
                  onChange={(e) => {
                    setName(e.target.value);
                    setKey(crypto.randomUUID());
                  }}
                />
              )}
              <ErrorMessage error={mutation.error} />
              <DialogFooter
                className={
                  editing
                    ? "bg-transparent py-3 flex-row flex-wrap justify-end"
                    : "bg-transparent py-3 grid grid-cols-1 sm:grid-cols-2"
                }
              >
                <Button
                  size="sm"
                  type="button"
                  variant="outline"
                  disabled={mutation.isPending}
                  onClick={() => setMode(undefined)}
                >
                  Отмена
                </Button>
                <Button
                  size="sm"
                  type="submit"
                  disabled={mutation.isPending || (editing && (!name.trim() || name.trim() === item?.name))}
                >
                  {mode === "create"
                    ? "Создать"
                    : mode === "update"
                      ? "Сохранить"
                      : mode === "archive"
                        ? "В архив"
                        : "Восстановить"}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        )}
      </Dialog>
    </div>
  );
}
