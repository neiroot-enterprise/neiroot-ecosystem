import { useEffect, useRef, useState } from "react";
import { Sheet, SheetContent, SheetTitle } from "@/shared/ui/sheet";
import { assignmentPencilClassName, employeeSheetContentClassName } from "./employee-card-ui";
import { PolicyEditor } from "./policy-editor";
import { useQuery } from "@tanstack/react-query";
import { EmployeeTooltip } from "./employee-tooltip";
import { ChevronRight, Pencil } from "lucide-react";
import { api } from "@/shared/api/client";
import type { components } from "@/shared/api/schema.gen";
import { Button } from "@/shared/ui/button";
import { Busy, ErrorMessage } from "@/shared/ui/components";
import { permissions, type Kind, type Permission } from "./work-permissions";
import type { Workplace } from "./workplace-role";

type Source = components["schemas"]["WorkSource"];
type Right = components["schemas"]["WorkRight"];

function groupRights(rights: Right[], names: Map<string, string>) {
  const groups = new Map<string, { title: string; source: Source; actions: Map<string, string> }>();
  for (const right of rights) {
    for (const source of right.sources) {
      const { kind, objectId, scope } = source;
      const key = [kind, objectId, source.contractRevisionId].join(":");
      let group = groups.get(key);
      if (!group) {
        const name = names.get(objectId ?? "") ?? "Название недоступно";
        const title = {
          department: `Отдел «${name}»`,
          position: `Должность «${name}»`,
          ownership: "Владение предприятием",
          role: "Роль администратора",
          base: "Базовое право",
          partner: "Партнёрский договор",
        }[kind];
        group = { title, source, actions: new Map() };
        groups.set(key, group);
      }
      // A wider grant may cover a narrower source in the effective result.
      const dept = scope.departmentId;
      const action = dept && right.action === "assign_enterprise" ? "assign_branch" : right.action;
      let label = permissions[action as Permission] ?? action;
      if (dept && (kind !== "department" || dept !== objectId)) {
        label += ` · Отдел «${names.get(dept) ?? "Название недоступно"}» и его подотделы`;
      }
      group.actions.set(action + ":" + dept, label);
    }
  }
  return groups;
}

export function WorkplaceDetails({ place, subject }: { place: Workplace; subject?: string }) {
  const { enterpriseId, employeeId, assignments } = place;
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<{ kind: Kind; id: string; name: string }>();
  const [sheetOpen, setSheetOpen] = useState(false);
  const [dirty, setDirty] = useState(false);
  const keyboardClose = useRef(false);
  const editTrigger = useRef<HTMLButtonElement | null>(null);
  const anchor = useRef<HTMLButtonElement>(null);
  const root = "/api/v2/enterprises/" + enterpriseId + "/employees";
  const access = useQuery({
    queryKey: ["employee-access", subject, enterpriseId],
    queryFn: ({ signal }) =>
      api<components["schemas"]["EnterpriseEmployeeAccess"]>(root + "/access", { signal }),
    enabled: !!place.role,
  });
  const canEdit = !!access.data && !access.error && !access.data.archived && access.data.role !== "user";
  const visible =
    !!place.role && place.period?.state === "open" && (canEdit || access.data?.employeeId === employeeId);
  const rights = useQuery({
    queryKey: ["employee-rights", subject, enterpriseId, employeeId, place.period?.id],
    queryFn: ({ signal }) =>
      api<components["schemas"]["WorkRight"][]>(root + "/" + employeeId + "/permissions", { signal }),
    enabled: visible,
    staleTime: 0,
  });
  const [showSaved, setShowSaved] = useState(false);
  useEffect(() => {
    if (!showSaved) return;
    const timer = window.setTimeout(() => setShowSaved(false), 10000);
    return () => window.clearTimeout(timer);
  }, [showSaved]);
  function closeEditor(saved = false) {
    setSheetOpen(false);
    setDirty(false);
    setShowSaved(saved);
  }
  const names = new Map(
    assignments?.flatMap((a) =>
      [a.department, a.position].flatMap((o) => (o ? [[o.id, o.name] as const] : [])),
    ),
  );
  return (
    <>
      {assignments?.length === 0 && <p className="text-sm text-muted-foreground">Без отдела и должности</p>}
      {!!assignments?.length && (
        <div className="my-1 grid min-w-0 gap-3">
          {assignments.map((a) => (
            <dl key={a.id} className="grid grid-cols-[5rem_minmax(0,1fr)] gap-x-2 gap-y-1 text-sm">
              <dt className="text-muted-foreground">Отдел:</dt>
              <dd className="wrap-anywhere">{a.department?.name ?? "Без отдела"}</dd>
              <dt className="text-muted-foreground">Должность:</dt>
              <dd className="wrap-anywhere">{a.position?.name ?? "Без должности"}</dd>
            </dl>
          ))}
        </div>
      )}
      {access.isLoading && place.period?.state === "open" && (
        <div data-access-pending="" aria-hidden="true" className="h-8" />
      )}
      {visible && (
        <div className={rights.isLoading ? "invisible text-sm" : "text-sm"}>
          <div className="flex items-center flex-wrap gap-x-2">
            <Button
              ref={anchor}
              size="sm"
              variant="ghost"
              className="-ml-2 max-w-full text-primary aria-expanded:[&:not(:hover)]:bg-transparent aria-expanded:[&:not(:hover)]:text-primary"
              aria-expanded={open}
              onClick={(event) => {
                if (event.detail > 0) event.currentTarget.blur();
                setOpen((expanded) => !expanded);
              }}
            >
              <ChevronRight className={open ? "rotate-90" : ""} />
              Полномочия в предприятии <span className="text-muted-foreground">{rights.data?.length}</span>
            </Button>
            {showSaved && (
              <span role="status" className="text-primary font-medium">
                ✓ Полномочия сохранены
              </span>
            )}
          </div>
          {open && (
            <div className="ml-3 grid">
              {rights.isPending ? (
                <Busy />
              ) : rights.error ? (
                <>
                  <ErrorMessage error={rights.error} />
                  <Button variant="outline" onClick={() => rights.refetch()}>
                    Повторить
                  </Button>
                </>
              ) : rights.data.length === 0 ? (
                <p>Дополнительных полномочий нет.</p>
              ) : (
                Array.from(groupRights(rights.data, names), ([key, { title, source, actions }]) => {
                  const job = source.kind === "position";
                  const edit = job ? "Изменить полномочия должности" : "Изменить полномочия отдела";
                  return (
                    <div className="not-first:mt-1" key={key}>
                      <div className="flex items-center gap-1 min-h-6">
                        <span className="min-w-0 font-medium wrap-anywhere">{title}</span>
                        {canEdit && source.objectId && (job || source.kind === "department") && (
                          <EmployeeTooltip label={edit} side="bottom">
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-sm"
                              aria-label={
                                edit + " «" + (names.get(source.objectId) ?? "Название недоступно") + "»"
                              }
                              className={assignmentPencilClassName}
                              onClick={(event) => {
                                if (!source.objectId) return;
                                keyboardClose.current = event.detail === 0;
                                editTrigger.current = event.currentTarget;
                                setShowSaved(false);
                                setSheetOpen(true);
                                setEditing({
                                  kind: job ? "positions" : "departments",
                                  id: source.objectId,
                                  name: names.get(source.objectId) ?? "Название недоступно",
                                });
                              }}
                            >
                              <Pencil aria-hidden />
                            </Button>
                          </EmployeeTooltip>
                        )}
                      </div>
                      <ul className="ml-3.5 space-y-1">
                        {Array.from(actions, ([id, label]) => (
                          <li className="wrap-anywhere" key={id}>
                            {label}
                          </li>
                        ))}
                      </ul>
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>
      )}
      {visible && canEdit && (
        <Sheet
          open={sheetOpen}
          onOpenChangeComplete={(next) => {
            if (!next) setEditing(undefined);
          }}
          onOpenChange={(next) => {
            if (!next && !dirty) closeEditor();
          }}
        >
          {editing && (
            <SheetContent
              side="right"
              showCloseButton={false}
              onClickCapture={(event) => {
                keyboardClose.current = event.detail === 0;
              }}
              onKeyDownCapture={(event) => {
                if (event.key === "Tab") keyboardClose.current = true;
              }}
              finalFocus={() => {
                if (!keyboardClose.current) return false;
                return editTrigger.current?.isConnected ? editTrigger.current : anchor.current;
              }}
              className={employeeSheetContentClassName + " overflow-hidden gap-0"}
            >
              <SheetTitle className="sr-only">
                Полномочия {editing.kind === "positions" ? "должности" : "отдела"} «{editing.name}»
              </SheetTitle>
              <p className="mx-4 mt-4 mb-1 text-muted-foreground wrap-anywhere">Предприятие: {place.name}</p>
              <PolicyEditor
                enterprise={{ id: enterpriseId, name: place.name }}
                kind={editing.kind}
                item={{ id: editing.id, name: editing.name, archived: false }}
                onLock={setDirty}
                onCancel={() => closeEditor()}
                onSaved={() => closeEditor(true)}
              />
            </SheetContent>
          )}
        </Sheet>
      )}
    </>
  );
}
