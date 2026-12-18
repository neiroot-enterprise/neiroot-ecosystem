import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { EmployeeTooltip } from "./employee-tooltip";
import { ChevronRight, Pencil } from "lucide-react";
import { api } from "@/shared/api/client";
import type { components } from "@/shared/api/schema.gen";
import { Button } from "@/shared/ui/button";
import { Busy, ErrorMessage } from "@/shared/ui/components";
import { permissions, policyPath, type ReturnCard, type Permission } from "./work-permissions";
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
  const location = useLocation();
  const restore: (ReturnCard & { saved?: boolean }) | undefined = location.state?.restore;
  const returning = restore?.enterprise === enterpriseId;
  const [open, setOpen] = useState(returning);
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
  const [showSaved, setShowSaved] = useState(returning && restore.saved);
  useEffect(() => {
    if (!showSaved) return;
    const timer = window.setTimeout(() => setShowSaved(false), 10000);
    return () => window.clearTimeout(timer);
  }, [showSaved]);
  const restored = useRef(false);
  useEffect(() => {
    if (!returning || !restore || restored.current || !rights.isSuccess || rights.isFetching) return;
    const frame = requestAnimationFrame(() => {
      restored.current = true;
      anchor.current?.focus({ preventScroll: true });
      window.scrollTo(0, restore.scroll);
      if (anchor.current && anchor.current.getBoundingClientRect().top > window.innerHeight)
        anchor.current.scrollIntoView({ block: "center" });
    });
    return () => cancelAnimationFrame(frame);
  }, [returning, restore, rights.isSuccess, rights.isFetching]);
  const names = new Map(
    assignments?.flatMap((a) =>
      [a.department, a.position].flatMap((o) => (o ? [[o.id, o.name] as const] : [])),
    ),
  );
  return (
    <>
      {assignments?.length === 0 && <p className="text-sm text-muted-foreground">Без отдела и должности</p>}
      {assignments?.map((a) => (
        <dl key={a.id} className="my-1 grid grid-cols-[max-content_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
          {a.department && (
            <>
              <dt className="text-muted-foreground">Отдел:</dt>
              <dd className="wrap-anywhere">{a.department.name}</dd>
            </>
          )}
          {a.position && (
            <>
              <dt className="text-muted-foreground">Должность:</dt>
              <dd className="wrap-anywhere">{a.position.name}</dd>
            </>
          )}
        </dl>
      ))}
      {visible && (
        <div className="text-sm">
          <div className="flex items-center flex-wrap gap-x-2">
            <Button
              ref={anchor}
              size="sm"
              variant="ghost"
              className="-ml-2 max-w-full text-primary"
              aria-expanded={open}
              onClick={() => setOpen(!open)}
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
                            <Link
                              aria-label={
                                edit + " «" + (names.get(source.objectId) ?? "Название недоступно") + "»"
                              }
                              className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-primary hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
                              to={policyPath(
                                enterpriseId,
                                job ? "positions" : "departments",
                                source.objectId,
                              )}
                              state={{
                                returnCard: {
                                  path: location.pathname + location.search,
                                  enterprise: enterpriseId,
                                  scroll: window.scrollY,
                                  directorySearch: location.state?.directorySearch,
                                } satisfies ReturnCard,
                              }}
                            >
                              <Pencil size={15} aria-hidden />
                            </Link>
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
    </>
  );
}
