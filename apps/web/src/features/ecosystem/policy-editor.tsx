import { useState, useRef } from "react";
import { useBlocker } from "react-router-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Minus, Plus, TriangleAlert } from "lucide-react";
import { api, APIError } from "@/shared/api/client";
import type { components } from "@/shared/api/schema.gen";
import { Button } from "@/shared/ui/button";
import { AssignmentFooter } from "./employee-card-ui";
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
  onPosition?: (item: CatalogObject) => void;
  onSaved?: () => void;
  onCancel?: () => void;
}) {
  const job = kind === "positions";
  const scopeTitle = (i: number) =>
    i === 0
      ? "Во всём предприятии"
      : job
        ? "В отделе назначения и его подотделах"
        : "В отделе и его подотделах";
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
  const [pointerInput, setPointerInput] = useState(false);
  const [message, setMessage] = useState("");
  const requestKey = useRef("");
  const leaving = useRef(false);
  const blocker = useBlocker(() => !!draft && !leaving.current);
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
      onSaved?.();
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
    onCancel?.();
  }
  const title = (
    <header className="flex items-center justify-between gap-2">
      <h2 className="text-lg font-semibold wrap-anywhere">
        {onPosition ? item.name : (job ? "Должность" : "Отдел") + " «" + item.name + "»"}
      </h2>
      {job && onPosition && (
        <PositionActions item={item} enterprise={enterprise.id} disabled={!!draft} done={onPosition} />
      )}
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
        {onCancel && (
          <Button variant="outline" onClick={reset}>
            Отмена
          </Button>
        )}
        <Button onClick={() => policy.refetch()}>Повторить</Button>
      </>
    );
  const inSheet = !onPosition;
  const notice =
    draft && !preview && !conflict ? (
      <p role="status" className="mr-auto text-amber-800 dark:text-amber-300">
        Черновик · Изменения не сохранены. Обновление страницы сбросит их.
      </p>
    ) : message ? (
      <p className="mr-auto text-primary" role="status">
        {message}
      </p>
    ) : null;
  const actions = (
    <>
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
    </>
  );
  const content = (
    <>
      {preview && draft ? (
        <div className="space-y-3">
          <h2 className="text-lg font-semibold">Сохранить изменения полномочий?</h2>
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
                  {groups.map((group, i) => {
                    const changed = group.filter((p) => diff.includes(p));
                    return (
                      changed.length > 0 && (
                        <div key={i} className="mt-1.5 ml-6">
                          <h4 className="font-medium text-muted-foreground">{scopeTitle(i)}</h4>
                          <ul className="list-disc pl-4">
                            {changed.map((p) => (
                              <li key={p}>{permissions[p]}</li>
                            ))}
                          </ul>
                        </div>
                      )
                    );
                  })}
                  {!add && (
                    <p className="mt-2 text-muted-foreground">
                      У сотрудника останутся права, которые он получает через роль,{" "}
                      {job ? "отдел или другую должность" : "другой отдел или должность"}.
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
              ? "Выбранные полномочия получат все сотрудники на этой должности в выбранном предприятии."
              : "Выбранные полномочия получат все сотрудники, назначенные непосредственно в этот отдел."}
          </p>
          {groups.map((group, i) => (
            <fieldset
              key={i}
              className="mt-2.5 grid min-w-0 gap-1.5"
              disabled={mutation.isPending || conflict}
            >
              <legend className="mb-1.5 font-semibold">{scopeTitle(i)}</legend>
              {job && i === 1 && (
                <p className="text-muted-foreground">
                  Без привязки должности к отделу эти права не действуют.
                </p>
              )}
              {group.map((p) => (
                <label key={p} className="flex items-start gap-2">
                  <Checkbox
                    className={
                      pointerInput
                        ? "mt-0.5 focus-visible:ring-0! focus-visible:not-data-checked:border-input!"
                        : "mt-0.5"
                    }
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
                  <span>
                    {permissions[p]}
                    {draft && draft.original.permissions.includes(p) !== values.includes(p) && (
                      <span className="ml-2 whitespace-nowrap text-xs text-amber-800 dark:text-amber-300">
                        {values.includes(p) ? "Добавится" : "Будет снято"}
                      </span>
                    )}
                  </span>
                </label>
              ))}
            </fieldset>
          ))}
        </>
      )}
      <ErrorMessage className="mt-3" error={mutation.error} />
    </>
  );
  return (
    <>
      {inSheet ? (
        <div
          key={preview ? "preview" : "edit"}
          className="min-h-0 flex-1 overflow-y-auto px-4 pb-4"
          onPointerDownCapture={() => setPointerInput(true)}
          onFocusCapture={(event) => {
            if (event.target.matches(":focus-visible")) setPointerInput(false);
          }}
          onKeyDownCapture={(event) => {
            if (event.key !== "Escape") setPointerInput(false);
          }}
        >
          {content}
        </div>
      ) : (
        content
      )}
      {inSheet ? (
        <AssignmentFooter notice={notice}>{actions}</AssignmentFooter>
      ) : (
        <div className="mt-3 flex flex-wrap items-center justify-end gap-2 border-t pt-3">
          {notice}
          {actions}
        </div>
      )}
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
