import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import { api } from "@/shared/api/client";
import type { components } from "@/shared/api/schema.gen";
import { Button } from "@/shared/ui/button";
import { Busy, ErrorMessage } from "@/shared/ui/components";
import { permissions, policyPath, type ReturnCard, type Permission } from "./work-permissions";
import type { Workplace } from "./workplace-role";

export function WorkplaceDetails({ place, subject }: { place: Workplace; subject?: string }) {
  const { enterpriseId, employeeId, assignments } = place;
  const location = useLocation();
  const restore: (ReturnCard & { saved?: boolean }) | undefined = location.state?.restore;
  const returning = restore?.enterprise === enterpriseId;
  const [open, setOpen] = useState(returning);
  const [expanded, setExpanded] = useState<string[]>(returning ? restore.expanded : []);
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
    const timer = window.setTimeout(() => setShowSaved(false), 5000);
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
            <p role="status" className="text-primary">
              Полномочия сохранены
            </p>
          )}
          {open && (
            <div className="ml-3 grid gap-1">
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
                rights.data.map((r) => {
                  const id = r.action + ":" + r.scope.departmentId,
                    show = expanded.includes(id);
                  const dep = r.scope.departmentId && names.get(r.scope.departmentId);
                  return (
                    <div key={id} className="py-1">
                      <button
                        className="flex w-full cursor-pointer flex-wrap items-center gap-1 rounded-sm py-1 text-left font-medium hover:bg-accent"
                        aria-expanded={show}
                        onClick={() =>
                          setExpanded(show ? expanded.filter((k) => k !== id) : [...expanded, id])
                        }
                      >
                        <ChevronRight size={16} className={show ? "rotate-90" : ""} />
                        {permissions[r.action as Permission] ?? r.action}
                        {dep && " · " + dep}
                        <span className="text-muted-foreground">({r.sources.length})</span>
                      </button>
                      {show &&
                        r.sources.map((s, i) => {
                          const job = s.kind === "position";
                          const title =
                            s.kind === "ownership"
                              ? "Владение предприятием"
                              : s.kind === "role"
                                ? "Роль администратора"
                                : s.kind === "base"
                                  ? "Базовое право"
                                  : s.kind === "partner"
                                    ? "Партнёрский договор"
                                    : (job ? "Должность" : "Отдел") +
                                      " «" +
                                      (names.get(s.objectId ?? "") ?? "Название недоступно") +
                                      "»";
                          return (
                            <div
                              className="ml-5 flex flex-wrap items-center justify-between gap-1 py-1"
                              key={i}
                            >
                              <span>
                                {title}
                                {s.scope.departmentId &&
                                  (job || s.scope.departmentId !== r.scope.departmentId) &&
                                  " · Только отдел «" +
                                    (names.get(s.scope.departmentId) ?? "Название недоступно") +
                                    "» и его подотделы"}
                              </span>
                              {canEdit && s.objectId && (job || s.kind === "department") && (
                                <Link
                                  className="text-primary hover:underline"
                                  to={policyPath(enterpriseId, job ? "positions" : "departments", s.objectId)}
                                  state={{
                                    returnCard: {
                                      path: location.pathname + location.search,
                                      enterprise: enterpriseId,
                                      expanded,
                                      scroll: window.scrollY,
                                      directorySearch: location.state?.directorySearch,
                                    } satisfies ReturnCard,
                                  }}
                                >
                                  Изменить полномочия
                                </Link>
                              )}
                            </div>
                          );
                        })}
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
