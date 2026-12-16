import { useState, useRef, useEffect } from "react";
import { useBlocker } from "react-router-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Minus, Plus, TriangleAlert } from "lucide-react";
import { api, APIError } from "@/shared/api/client";
import type { components } from "@/shared/api/schema.gen";
import { Button } from "@/shared/ui/button";
import { Checkbox } from "@/shared/ui/checkbox";
import { Busy, ErrorMessage } from "@/shared/ui/components";
import { EmployeeConfirmationSheet } from "./employee-confirmation-sheet";
import { PositionActions } from "./position-actions";
import { groups, permissions, type Kind, type Permission, type CatalogObject } from "./work-permissions";
type Policy = components["schemas"]["WorkPolicy"];
type Preview = components["schemas"]["WorkPreview"];
export function PolicyEditor({
  enterprise,
  kind,
  item,
  onLock,
  onPosition,
  onSaved,
  onCancel,
}: {
  enterprise: { id: string; name: string };
  kind: Kind;
  item: CatalogObject;
  onLock: (locked: boolean) => void;
  onPosition: (item: CatalogObject) => void;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const job = kind === "positions";
  const client = useQueryClient();
  const root = "/api/v2/enterprises/" + enterprise.id;
  const url = root + "/" + kind + "/" + item.id + "/permissions";
  const key = ["work-policy", url];
  const policy = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => api<Policy>(url, { signal }),
    enabled: !item.archived,
    staleTime: 0,
  });
  const [draft, setDraft] = useState<{ original: Policy; values: Permission[] }>();
  const [preview, setPreview] = useState<Preview>();
  const [message, setMessage] = useState("");
  const requestKey = useRef("");
  const leaving = useRef(false);
  const blocker = useBlocker(() => !!draft && !leaving.current);
  useEffect(() => {
    if (!draft) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [draft]);
  const values = draft?.values ?? policy.data?.permissions ?? [];
  const mutation = useMutation({
    mutationFn: async () => {
      if (!draft) return;
      if (!preview) {
        const checked = await api<Preview>(root + "/permission-preview", {
          method: "POST",
          body: JSON.stringify({ [job ? "positionId" : "departmentId"]: item.id, permissions: values }),
        });
        if (checked.version !== draft.original.version)
          throw new APIError("preview_changed", "Настройки или назначения изменились. Обновите данные.", 409);
        requestKey.current = crypto.randomUUID();
        setPreview(checked);
        return;
      }
      const result = await api<Policy>(url, {
        method: "PUT",
        headers: { "Idempotency-Key": requestKey.current },
        body: JSON.stringify({ permissions: values, previewVersion: preview.version }),
      });
      client.setQueryData(key, result);
      await Promise.all(
        ["employee-rights", "employee", "employees"].map((k) => client.invalidateQueries({ queryKey: [k] })),
      );
      setDraft(undefined);
      setPreview(undefined);
      onLock(false);
      setMessage("Полномочия сохранены");
      leaving.current = true;
      onSaved();
    },
  });
  const conflict = mutation.error instanceof APIError && mutation.error.code === "preview_changed";
  function reset() {
    setDraft(undefined);
    setPreview(undefined);
    mutation.reset();
    onLock(false);
    setMessage("");
    leaving.current = true;
    onCancel();
  }
  const title = (
    <header className="flex items-center justify-between gap-2">
      <h2 className="text-lg font-semibold wrap-anywhere">{item.name}</h2>
      {job && <PositionActions item={item} enterprise={enterprise.id} disabled={!!draft} done={onPosition} />}
    </header>
  );
  if (item.archived)
    return (
      <>
        {title}
        <p className="text-muted-foreground">{job ? "Должность в архиве" : "Отдел в архиве"}</p>
      </>
    );
  if (policy.isPending) return <Busy />;
  if (policy.error)
    return (
      <>
        <ErrorMessage error={policy.error} />
        <Button onClick={() => policy.refetch()}>Повторить</Button>
      </>
    );
  return (
    <>
      {preview && draft ? (
        <div className="space-y-3">
          <h2 className="text-lg font-semibold">Сохранить изменения полномочий?</h2>
          <p>Предприятие «{enterprise.name}»</p>
          <p className="font-medium">
            {job ? "Должность" : "Отдел"} «{item.name}»
          </p>
          <div className="flex gap-2 rounded-lg border border-amber-400/40 bg-amber-500/10 p-3 text-amber-900 dark:text-amber-200">
            <TriangleAlert className="size-5 shrink-0" />
            <div>
              {[...(preview.warnings ?? []), ...(preview.consequences ?? [])].map((t) => (
                <p key={t}>{t}</p>
              ))}
            </div>
          </div>
          {[true, false].map((add) => {
            const diff = (add ? values : draft.original.permissions).filter(
              (p) => !(add ? draft.original.permissions : values).includes(p),
            );
            return (
              diff.length > 0 && (
                <div key={String(add)}>
                  <h3 className="flex items-center gap-2 font-semibold">
                    {add ? <Plus size={16} /> : <Minus size={16} />}
                    {add ? "Добавятся полномочия" : "Будут сняты полномочия"}
                  </h3>
                  {diff.map((p) => (
                    <p key={p} className="ml-6">
                      {permissions[p]}
                    </p>
                  ))}
                  {!add && (
                    <p className="mt-2 text-muted-foreground">
                      Сотрудник сохранит снятое право, если его также даёт роль, другой отдел или должность.
                    </p>
                  )}
                </div>
              )
            );
          })}
          {preview.blockedReasons?.map((t) => (
            <p key={t}>{t}</p>
          ))}
        </div>
      ) : (
        <>
          {title}
          <p className="mt-1 text-muted-foreground">
            {job
              ? "Выбранные полномочия получат все сотрудники на этой должности в предприятии «" +
                enterprise.name +
                "»."
              : "Выбранные полномочия получат все сотрудники, назначенные непосредственно в этот отдел."}
          </p>
          {groups.map((group, i) => (
            <fieldset key={i} className="mt-4 grid min-w-0 gap-3" disabled={mutation.isPending || conflict}>
              <legend className="mb-2 font-semibold">
                {i === 0
                  ? "Во всём предприятии"
                  : job
                    ? "В отделе назначения и его подотделах"
                    : "В отделе и его подотделах"}
              </legend>
              {job && i === 1 && (
                <p className="text-muted-foreground">
                  Без привязки должности к отделу эти права не действуют.
                </p>
              )}
              {group.map((p) => (
                <label key={p} className="flex items-start gap-2">
                  <Checkbox
                    className="mt-0.5"
                    checked={values.includes(p)}
                    onCheckedChange={(checked) => {
                      const original = draft?.original ?? policy.data;
                      const next = checked ? [...values, p] : values.filter((v) => v !== p);
                      const dirty =
                        next.length !== original.permissions.length ||
                        next.some((v) => !original.permissions.includes(v));
                      setDraft(dirty ? { original, values: next } : undefined);
                      onLock(dirty);
                      mutation.reset();
                      leaving.current = false;
                      setMessage("");
                    }}
                  />
                  {permissions[p]}
                </label>
              ))}
            </fieldset>
          ))}
        </>
      )}
      {message && (
        <p className="mt-3 text-primary" role="status">
          {message}
        </p>
      )}
      <ErrorMessage className="mt-3" error={mutation.error} />
      <div className="mt-5 flex flex-wrap justify-end gap-2 border-t pt-4">
        <Button
          size="sm"
          variant="outline"
          disabled={mutation.isPending}
          onClick={() => {
            if (preview) {
              setPreview(undefined);
              if (!conflict) mutation.reset();
            } else reset();
          }}
        >
          {preview ? "Назад" : "Отмена"}
        </Button>
        {conflict ? (
          <Button
            size="sm"
            onClick={() => {
              setDraft(undefined);
              setPreview(undefined);
              onLock(false);
              mutation.reset();
              void policy.refetch();
            }}
          >
            Сбросить и обновить
          </Button>
        ) : (
          <Button
            size="sm"
            disabled={!draft || mutation.isPending || (!!preview && !preview.allowedActions.includes("save"))}
            onClick={() => mutation.mutate()}
          >
            {preview ? "Сохранить" : "Далее"}
          </Button>
        )}
      </div>
      <EmployeeConfirmationSheet
        open={blocker.state === "blocked"}
        onOpenChange={(v) => {
          if (!v) blocker.reset?.();
        }}
        title="Отменить изменения?"
        description="Несохранённые изменения полномочий будут потеряны."
        cancelLabel="Остаться"
        confirmLabel="Выйти"
        pending={mutation.isPending}
        onConfirm={() => blocker.proceed?.()}
      />
    </>
  );
}
