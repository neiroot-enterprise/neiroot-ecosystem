import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus, TriangleAlert, Undo2 } from "lucide-react";
import { api, APIError, canManage, roleNames } from "@/shared/api/client";
import type { components } from "@/shared/api/schema.gen";
import { Busy, ErrorMessage } from "@/shared/ui/components";
import { Badge } from "@/shared/ui/badge";
import { SelectField } from "@/shared/ui/select";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/shared/ui/sheet";
import {
  EmployeeCardButton as Button,
  AssignmentFooter,
  EmployeeRemoveIcon,
  employeeRemoveButtonClassName,
  assignmentPencilClassName,
  employeeSheetContentClassName,
} from "./employee-card-ui";
import { EmployeeConfirmationSheet } from "./employee-confirmation-sheet";
import { refreshEmployeeAssignmentViews } from "./employee-assignment-queries";
import { employeeAPI, type EmployeeScope } from "./employee-scope";
import type { Workplace } from "./workplace-role";

type Schema = components["schemas"];
type Placement = Schema["PeriodPositionAddition"];
type Row = { id?: string; value: Placement; removed?: boolean };
export type HiringRow = Placement & { departmentName?: string; positionName?: string };
type DraftPlace = Pick<Workplace, "enterpriseId" | "name"> & {
  role: Schema["AssignableRole"];
  rows: HiringRow[];
  requiresDepartment: boolean;
  apply?: (role: Schema["AssignableRole"], rows: HiringRow[]) => void;
  period?: never;
  assignments?: never;
  allowedActions?: never;
};
type EditorPlace = Workplace | DraftPlace;
type InlineDraft = (fields: ReactNode, placements: Placement[], blocked: boolean) => ReactNode;
type Props = { existingAssignments?: Workplace["assignments"]; inlineDraft?: InlineDraft; canEditRole?: boolean; place: EditorPlace; tenant: EmployeeScope; name: string; onDirty?: (value: boolean) => void };
function equal(a: Placement, b: Placement) {
  return a.departmentId === b.departmentId && a.positionId === b.positionId;
}
function rowsOf(place: EditorPlace): Row[] {
  if ("rows" in place) return place.rows.map(({ departmentId, positionId }, i) => ({
    id: "draft-" + i, value: { departmentId, positionId },
  }));
  return (place.assignments ?? [])
    .filter((a) => a.state === "active")
    .map((a) => ({ id: a.id, value: { departmentId: a.department?.id, positionId: a.position?.id } }));
}
function changes(periodId: string, original: Row[], rows: Row[]): Schema["ChangePeriodPositions"] {
  const change: Schema["ChangePeriodPositions"] = { periodId };
  for (const row of rows) {
    if (!row.id) (change.add ??= []).push(row.value);
    else if (row.removed) (change.remove ??= []).push(row.id);
    else if (!equal(original.find((a) => a.id === row.id)!.value, row.value))
      (change.replace ??= []).push({ assignmentId: row.id, target: row.value });
  }
  return change;
}
async function catalogs(tenant: EmployeeScope, signal: AbortSignal) {
  const root = "/api/v2/enterprises/" + tenant.id;
  const departments = await api<Schema["CatalogList"]>(root + "/departments?status=active", { signal });
  const positions: Schema["WorkPosition"][] = [];
  while (true) {
    const page = await api<Schema["WorkPositionPage"]>(
      root + "/positions?status=active&limit=100&offset=" + positions.length,
      { signal },
    );
    positions.push(...page.items);
    if (!page.items.length || positions.length >= page.total) break;
  }
  return {
    departments: departments.items.filter((d) => !d.effectiveArchived),
    positions: positions.filter((p) => !p.archived),
  };
}
function Action({
  ref,
  label,
  run,
  children,
  remove = false,
}: {
  ref?: Ref<HTMLButtonElement>;
  label: string;
  run: () => void;
  children: ReactNode;
  remove?: boolean;
}) {
  return (
    <Button
      variant="ghost"
      ref={ref}
      title={label}
      aria-label={label}
      tooltipSide="bottom"
      className={remove ? employeeRemoveButtonClassName : assignmentPencilClassName + " px-0"}
      onClick={run}
    >
      {children}
    </Button>
  );
}
export function WorkAssignmentEditor({ existingAssignments, inlineDraft, canEditRole, place, tenant, name, onDirty }: Props) {
  const keyboardClose = useRef(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const form = useRef<HTMLDivElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const restoreAddFocus = useRef(false);
  const list = useRef<HTMLDivElement>(null);
  const client = useQueryClient();
  const [pointerMode, setPointerMode] = useState(false);
  const [open, setOpen] = useState(!!inlineDraft);
  const [confirm, setConfirm] = useState(false);
  const [role, setRole] = useState(place.role);
  const [initial, begin] = useState(place);
  const [rows, setRows] = useState<Row[]>([]);
  const [index, select] = useState(-1);
  const [value, setValue] = useState<Placement>({});
  const retry = useRef<{ body: string; key: string } | null>(null);
  const original = rowsOf(initial);
  const editing = index >= 0;
  const adding = index === rows.length;
  const roleChanged = role !== initial.role;
  const hiring = "rows" in place;
  const active =
    place.enterpriseId === tenant.id &&
    place.period?.state === "open" &&
    !!place.assignments &&
    !tenant.archived;
  const allowed = hiring || (inlineDraft ? place.allowedActions.includes("assignOnRehire") : active && place.allowedActions?.includes("addAssignment"));
  const canChange = hiring || place.allowedActions?.includes("changeAssignment");
  const current = rowsOf(place);
  const stale =
    initial.period?.id !== place.period?.id ||
    initial.role !== place.role ||
    (roleChanged && !canEditRole) ||
    original.length !== current.length ||
    original.some((a) => !current.some((b) => a.id === b.id && equal(a.value, b.value)));
  const data = useQuery({
    queryKey: [hiring ? "hiring-options" : "assignment-options", tenant.subject, tenant.id, tenant.role],
    enabled: open && allowed,
    staleTime: 0,
    queryFn: async ({ signal }) => {
      const root = employeeAPI(tenant);
      if (hiring) {
        const options = await api<Schema["WorkFilterOptions"]>(root + "/filter-options", { signal });
        const available = (item: Schema["WorkOption"]) => !item.archived && item.enterpriseId === tenant.id;
        const departments = options.departments.filter(available).map(d => ({ ...d, parentId: undefined }));
        return {
          departments,
          positions: options.positions.filter(available),
          roots: place.requiresDepartment ? departments.map(d => d.id) : undefined,
        };
      }
      let roots: string[] | undefined;
      if (!canManage(tenant.role)) {
        const actor = await api<Schema["EnterpriseEmployeeAccess"]>(root + "/access", { signal });
        const rights = await api<Schema["WorkRight"][]>(root + "/" + actor.employeeId + "/permissions", {
          signal,
        });
        if (!rights.some((r) => r.action === "assign_enterprise" && !r.scope.departmentId))
          roots = rights.flatMap((r) =>
            r.action === "assign_branch" && r.scope.departmentId ? [r.scope.departmentId] : [],
          );
      }
      return { ...(await catalogs(tenant, signal)), roots };
    },
  });
  const departments = data.data?.departments ?? [],
    positions = data.data?.positions ?? [];
  const byId = new Map(departments.map((d) => [d.id, d]));
  const roots = data.data?.roots;
  function inScope(id?: string) {
    if (!roots) return true;
    while (id) {
      if (roots.includes(id)) return true;
      id = byId.get(id)?.parentId ?? undefined;
    }
    return false;
  }
  const empty = !value.departmentId && !value.positionId;
  const error = editing ? validate() : "";
  const inserting = adding && !empty && !error;
  const draft = inserting
    ? [{ value }, ...rows]
    : editing && !adding && !error
      ? rows.map((row, i) => i === index ? { ...row, value } : row)
      : rows;
  const change = changes(initial.period?.id ?? "", original, draft);
  const assignmentsChanged = !!(change.add || change.remove || change.replace);
  const changed = roleChanged || assignmentsChanged;
  const dirty = open && (changed || (editing && !equal(value, rows[index]?.value ?? {})));
  useEffect(() => {
    if (inlineDraft) return;
    onDirty?.(dirty);
    return () => onDirty?.(false);
  }, [dirty, onDirty, inlineDraft]);
  const close = () => {
    setConfirm(false);
    setOpen(false);
    select(-1);
  };
  const save = useMutation({
    mutationFn: async () => {
      if ("rows" in initial) throw new Error("Черновик доступен только в форме создания.");
      const path = employeeAPI(tenant) + "/" + initial.employeeId;
      if (!assignmentsChanged) {
        return api<void>(path + "/role", {
          method: "PATCH",
          body: JSON.stringify({ role, periodId: initial.period?.id }),
        });
      }
      const body = JSON.stringify(roleChanged ? { ...change, role } : change);
      if (retry.current?.body !== body) retry.current = { body, key: crypto.randomUUID() };
      await api<void>(path + "/assignments", {
        method: "PATCH",
        headers: { "Idempotency-Key": retry.current.key },
        body,
      });
    },
    onSuccess: async () => {
      await Promise.all([
        refreshEmployeeAssignmentViews(client, tenant.id),
        ...(roleChanged ? [client.invalidateQueries({ queryKey: ["session"] })] : []),
        client.invalidateQueries({ queryKey: ["employee-rights", tenant.subject, tenant.id] }),
        client.invalidateQueries({ queryKey: ["employee-access", tenant.subject, tenant.id] }),
      ]);
      close();
    },
    onError: async (e) => {
      if (e instanceof APIError && [403, 409, 404].includes(e.status))
        await Promise.all([client.invalidateQueries({ queryKey: ["employee"] }), data.refetch()]);
    },
  });
  function submit() {
    if (!hiring) return save.mutate();
    if (role !== "admin" && role !== "user") return;
    place.apply?.(role, draft.filter(row => !row.removed).map(({ value }) => ({
      ...value,
      departmentName: value.departmentId ? byId.get(value.departmentId)?.name : undefined,
      positionName: positions.find(p => p.id === value.positionId)?.name,
    })));
    close();
  }
  function requestClose() {
    if (!save.isPending) {
      if (dirty) setConfirm(true);
      else close();
    }
  }
  function edit(i: number) {
    setValue(rows[i]?.value ?? {});
    setRows(draft);
    select(inserting ? i + 1 : i);
    save.reset();
  }
  useLayoutEffect(() => {
    if (restoreAddFocus.current && !editing) {
      // Return focus before the sheet schedules its fallback for a removed field.
      restoreAddFocus.current = false;
      addButton.current?.focus({ preventScroll: true });
    }
    if (!editing) return;
    if (adding && list.current) list.current.scrollTop = 0;
    form.current?.scrollIntoView({ block: "nearest" });
    if (inlineDraft && !hiring && adding && pointerMode) {
      // The clicked button disappears. Keep focus inside the sheet without selecting a field.
      form.current?.focus({ preventScroll: true });
    } else {
      form.current?.querySelector("button")?.focus({ preventScroll: true });
    }
  }, [index, editing, adding]);
  function validate() {
    if (empty) return adding ? "" : "Выберите отдел или должность.";
    if (!inScope(value.departmentId)) return "Выберите отдел в доступной ветви.";
    if (existingAssignments?.some(a => a.state === "active" &&
      equal({departmentId: a.department?.id, positionId: a.position?.id}, value)))
      return "Такое назначение уже есть.";
    const duplicate = rows.find((row, i) => i !== index && equal(row.value, value));
    if (duplicate?.removed) return "Верните снятое назначение или выберите другое сочетание.";
    return duplicate ? "Такое назначение уже есть." : "";
  }
  function toggle(i: number) {
    save.reset();
    select(-1);
    const target = rows[i];
    setRows(draft.flatMap((r) => (r !== target ? [r] : r.id ? [{ ...r, removed: !r.removed }] : [])));
  }
  const removed =
    !!change.remove ||
    change.replace?.some((r) => {
      const old = original.find((o) => o.id === r.assignmentId)!.value;
      return (
        (old.departmentId && old.departmentId !== r.target.departmentId) ||
        (old.positionId && old.positionId !== r.target.positionId)
      );
    });
  const fieldLayout =
    "items-center @min-[17rem]:grid-cols-[5rem_minmax(0,1fr)] @min-[17rem]:gap-2 [&_[data-slot=select-value]]:block!";
  const inlineLayout =
    "grid-cols-[5rem_minmax(0,1fr)] items-center gap-2 [&_button]:w-fit! [&_button]:max-w-full [&_button]:gap-1 [&_button]:h-5! [&_button]:border-0 [&_button]:bg-transparent [&_button]:p-0 [&_button]:leading-5 [&_[data-slot=select-value]]:block!" +
    (pointerMode ? " [&_button:focus-visible]:ring-0!" : "");
  const editor = (
    <div
      ref={form}
      tabIndex={inlineDraft && !hiring ? -1 : undefined}
      className="relative grid gap-1 py-2 pr-7 text-sm leading-5 [&_label]:text-muted-foreground"
    >
      <SelectField
        disabled={save.isPending}
        compactOptions
        className={inlineLayout}
        label="Отдел:"
        value={value.departmentId ?? ""}
        items={[
          { value: "", label: roots ? "Выберите отдел" : "Без отдела" },
          ...departments.filter((d) => inScope(d.id)).map((d) => ({ label: d.name, value: d.id })),
        ]}
        onValueChange={(id) => {
          save.reset();
          setValue({ ...value, departmentId: id || undefined });
        }}
      />
      <SelectField
        disabled={save.isPending}
        compactOptions
        className={inlineLayout}
        label="Должность:"
        value={value.positionId ?? ""}
        items={[
          { value: "", label: "Без должности" },
          ...positions.map((p) => ({ label: p.name, value: p.id })),
        ]}
        onValueChange={(id) => {
          save.reset();
          setValue({ ...value, positionId: id || undefined });
        }}
      />
      {!save.isPending && (
        <div className="absolute top-1 right-0">
          <Action label={adding ? "Отменить добавление" : "Отменить изменение назначения"} run={() => select(-1)}>
            <Undo2 />
          </Action>
        </div>
      )}
    </div>
  );
  const blocked = !allowed || stale || !!data.error || !data.data || save.isPending;
  const action = canEditRole ? "Изменить роль и назначения" : "Изменить назначения";
  const fields = (
    <>
      <div className="flex min-h-8 items-center justify-between gap-2">
        {(inlineDraft || place.role) && <h4 className="font-medium">Назначения</h4>}
        {!blocked && (!adding || inserting) && (
          <Action ref={addButton} label="Добавить назначение" run={() => edit(rows.length)}>
            <Plus />
          </Action>
        )}
      </div>
      {!allowed || stale ? (
        <p role="alert">
          {!allowed
            ? "Нет права изменять назначения."
            : "Роль, назначения или период работы изменились. Откройте редактор заново."}
        </p>
      ) : data.error ? (
        <>
          <ErrorMessage error={data.error} />
          <Button variant="outline" onClick={() => data.refetch()}>
            Повторить
          </Button>
        </>
      ) : !data.data ? (
        <Busy />
      ) : (
        <>
          {adding && editor}
          {rows.map(({ id, value: v, removed }, i) => {
            const rowClass = i === 0 && !adding ? "pb-1" : "border-t py-1";
            const originalRow = initial.assignments?.find((a) => a.id === id);
            const originalDepartment = hiring ? original.find(r => r.id === id)?.value.departmentId : originalRow?.department?.id;
            const status = removed
              ? "Назначение будет снято"
              : !id
                ? "Назначение будет добавлено"
                : !equal(original.find((a) => a.id === id)!.value, v)
                  ? "Назначение будет изменено"
                  : "";
            return (
              <div key={id ?? i} className={rowClass}>
                {index === i ? editor : (
                  <div className="flex items-start py-2 [&_button]:-mt-1">
                    <dl
                      className={
                        "grid min-w-0 flex-1 grid-cols-[84px_minmax(0,1fr)] gap-x-1 gap-y-1 [&_dd]:truncate " +
                        (removed
                          ? "text-muted-foreground [&>*]:line-through"
                          : "")
                      }
                    >
                      <dt className="text-muted-foreground">Отдел:</dt>
                      <dd>
                        {v.departmentId
                          ? (byId.get(v.departmentId)?.name ?? originalRow?.department?.name)
                          : "Без отдела"}
                      </dd>
                      <dt className="text-muted-foreground">Должность:</dt>
                      <dd>
                        {v.positionId
                          ? (positions.find((p) => p.id === v.positionId)?.name ??
                            originalRow?.position?.name)
                          : "Без должности"}
                      </dd>
                    </dl>
                    {!blocked &&
                      (!id || (canChange && inScope(originalDepartment))) &&
                      (removed ? (
                        <Action label="Отменить снятие назначения" run={() => toggle(i)}>
                          <Undo2 />
                        </Action>
                      ) : (
                        <>
                          <Action label="Изменить назначение" run={() => edit(i)}>
                            <Pencil />
                          </Action>
                          <Action
                            label={id ? "Снять назначение" : "Убрать из черновика"}
                            run={() => toggle(i)}
                            remove
                          >
                            <EmployeeRemoveIcon />
                          </Action>
                        </>
                      ))}
                  </div>
                )}
                {status && (
                  <Badge
                    variant={removed ? "destructive" : "secondary"}
                    className={
                      removed
                        ? "mb-2 flex"
                        : "mb-2 flex bg-[#fff1d2] text-[#854600] dark:bg-[#493414] dark:text-[#ffdc94]"
                    }
                  >
                    {status}
                  </Badge>
                )}
              </div>
            );
          })}
          {!rows.length && !editing && <p className="text-muted-foreground">Без отдела и должности</p>}
        </>
      )}
    </>
  );
  if (inlineDraft) {
    return inlineDraft(
      <div ref={list} onPointerDownCapture={() => setPointerMode(true)}
        onKeyDownCapture={(event) => {
          setPointerMode(false);
          // Escape from a portalled popup belongs to the select, not the draft.
          if (!editing || event.key !== "Escape" || event.defaultPrevented ||
              !event.currentTarget.contains(event.target as Node) ||
              event.currentTarget.querySelector('[aria-expanded="true"]')) return;
          event.stopPropagation();
          restoreAddFocus.current = adding && !hiring;
          select(-1);
        }}>
        {fields}
        {error && <p role="alert" className="text-destructive">{error}</p>}
      </div>,
      draft.map(row => row.value),
      blocked || !!error,
    );
  }
  if (!allowed && !open) return null;
  return (
    <>
      <Button
        type="button"
        ref={trigger}
        variant="ghost"
        className={assignmentPencilClassName + " px-0"}
        title={action}
        tooltipSide="bottom"
        aria-label={action + " в «" + place.name + "»"}
        onClick={(event) => {
          keyboardClose.current = event.detail === 0;
          begin(place);
          setRole(place.role);
          setRows(rowsOf(place));
          retry.current = null;
          save.reset();
          setOpen(true);
        }}
      >
        <Pencil aria-hidden />
      </Button>
      <Sheet
        open={open}
        onOpenChange={(v, details) => {
          if (v) return;
          if (editing && details.reason === "escape-key") {
            details.cancel();
            if (!save.isPending) select(-1);
            return;
          }
          requestClose();
        }}
      >
        <SheetContent
          onPointerDownCapture={() => setPointerMode(true)}
          onKeyDownCapture={(event) => {
            // Escape closes the list without changing how it was opened.
            if (event.key !== "Escape") setPointerMode(false);
            if (event.key === "Tab") keyboardClose.current = true;
          }}
          onClickCapture={(event) => {
            keyboardClose.current = event.detail === 0;
            const target = event.target as Node;
            // Select options render in a portal outside the sheet.
            if (!editing || !event.currentTarget.contains(target) || form.current?.contains(target)) return;
            // Disabled buttons pass pointer clicks through to their footer.
            if (target instanceof Element && target.closest('[data-slot="sheet-footer"]')) return;
            setRows(draft);
            select(-1);
          }}
          side="right"
          showCloseButton={false}
          initialFocus={title}
          finalFocus={() => keyboardClose.current ? trigger.current : false}
          className={employeeSheetContentClassName + " gap-0 overflow-hidden text-sm"}
        >
          <SheetHeader className="shrink-0 gap-0 pb-0">
            <SheetTitle ref={title} tabIndex={-1} className="text-center leading-6 outline-none">
              {place.role ? "Роль и назначения" : "Назначения"}
            </SheetTitle>
            <SheetDescription className="mt-3 wrap-anywhere">{name || "Новый сотрудник"}</SheetDescription>
            <h3 className="mt-1 min-w-0 wrap-anywhere text-base font-medium text-primary">{place.name}</h3>
          </SheetHeader>
          <div ref={list} className="@container min-h-0 flex-1 overflow-y-auto px-4">
            {place.role && (
              <div className="mt-3 mb-2 border-b pb-3">
                {canEditRole ? (
                  <SelectField
                    className={fieldLayout + " [&_label]:text-muted-foreground"}
                    label="Роль:"
                    value={role ?? ""}
                    disabled={save.isPending || stale || !allowed}
                    items={[
                      { value: "user", label: roleNames.user },
                      { value: "admin", label: roleNames.admin },
                    ]}
                    onValueChange={(next) => {
                      if (next === "user" || next === "admin") setRole(next);
                      save.reset();
                    }}
                  />
                ) : (
                  <div className="flex items-center gap-2">
                    <span className="w-20 text-muted-foreground">Роль:</span>
                    {roleNames[place.role]}
                  </div>
                )}
              </div>
            )}
            {fields}
            {save.error && <ErrorMessage error={save.error} />}
          </div>
          <AssignmentFooter
            notice={
              error ? (
                <p role="alert" className="text-sm text-destructive">{error}</p>
              ) : removed ? (
                <div
                  role="note"
                  className="flex gap-2 rounded-lg border border-amber-400/40 bg-amber-500/10 p-3 text-amber-900 dark:text-amber-200"
                >
                  <TriangleAlert className="size-5 shrink-0" />
                  {draft.some((r) => !r.removed)
                    ? "У сотрудника могут сохраниться полномочия по другим назначениям."
                    : "Сотрудник останется в предприятии без отдела и должности. Выбранная роль сохранится."}
                </div>
              ) : null
            }
          >
            <Button variant="outline" disabled={save.isPending} onClick={requestClose}>
              Отмена
            </Button>
            <Button disabled={!changed || !!error || blocked} onClick={submit}>
              {hiring ? "Готово" : save.isPending ? "Сохраняем…" : "Сохранить"}
            </Button>
          </AssignmentFooter>
        </SheetContent>
      </Sheet>
      <EmployeeConfirmationSheet
        open={confirm}
        onOpenChange={setConfirm}
        title="Отменить изменения?"
        description="Несохранённые изменения будут потеряны."
        cancelLabel="Продолжить"
        confirmLabel="Отменить"
        confirmVariant="outline"
        onConfirm={close}
      />
    </>
  );
}
