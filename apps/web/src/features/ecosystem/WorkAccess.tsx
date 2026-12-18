import { useState, useEffect, useRef, type CSSProperties } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { ArrowLeft, ChevronDown, ChevronRight, Search, X } from "lucide-react";
import { api, canManage } from "@/shared/api/client";
import type { components } from "@/shared/api/schema.gen";
import { Button } from "@/shared/ui/button";
import { Busy, ErrorMessage } from "@/shared/ui/components";
import { Input } from "@/shared/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/shared/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/shared/ui/tabs";
import { ArchiveFilter, departmentRows } from "./Catalog";
import { PositionActions } from "./position-actions";
import { PolicyEditor } from "./policy-editor";
import type { CatalogObject, Kind, ReturnCard } from "./work-permissions";
type Enterprise = components["schemas"]["PersonalEnterprise"];
type Department = components["schemas"]["CatalogItem"];

export function WorkAccess({ enterprises }: { enterprises: Enterprise[] }) {
  const preferred = enterprises.find((e) => canManage(e.role)) ?? enterprises[0];
  const location = useLocation();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const origin = location.state?.returnCard as ReturnCard | undefined;
  const [enterpriseId, setEnterprise] = useState(params.get("enterprise") ?? preferred?.id);
  const [kind, setKind] = useState<Kind>(params.get("kind") === "positions" ? "positions" : "departments");
  const [initial, setInitial] = useState(params.get("object") ?? "");
  const [locked, setLocked] = useState(false);
  const enterprise = enterprises.find((e) => e.id === enterpriseId);
  function back(saved = false) {
    if (origin)
      navigate(origin.path, {
        replace: true,
        state: { directorySearch: origin.directorySearch, restore: { ...origin, saved } },
      });
  }
  if (!enterprises.length) return <p>Нет доступных предприятий.</p>;
  return (
    <div className="space-y-4">
      {origin && (
        <Button variant="ghost" onClick={() => back()}>
          <ArrowLeft />К карточке сотрудника
        </Button>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold tracking-tight md:text-3xl">Права доступа</h1>
        <div className="flex min-w-0 items-center gap-1 text-sm">
          <span className="text-muted-foreground">Предприятие:</span>
          {enterprises.length === 1 && enterprise ? (
            <span className="wrap-anywhere">{enterprise.name}</span>
          ) : (
            <Select
              items={enterprises.map((e) => ({ label: e.name, value: e.id }))}
              disabled={locked || !!origin}
              value={enterprise?.id ?? null}
              onValueChange={(id) => {
                if (id) {
                  if (!canManage(enterprises.find((e) => e.id === id)?.role)) {
                    navigate({ search: new URLSearchParams({ enterprise: id, kind }).toString() }, { replace: true });
                    return;
                  }
                  setEnterprise(id);
                  setInitial("");
                }
              }}
            >
              <SelectTrigger
                aria-label="Предприятие"
                className="min-w-0 border-0 bg-transparent px-0 dark:bg-transparent dark:hover:bg-transparent data-[size=default]:h-8 disabled:cursor-default disabled:opacity-50 data-disabled:cursor-default data-disabled:opacity-50"
              >
                <SelectValue placeholder="Выберите предприятие" />
              </SelectTrigger>
              <SelectContent
                align="end"
                side="bottom"
                collisionAvoidance={{ side: "none" }}
                className="w-max max-w-[calc(100vw-2rem)] min-w-(--anchor-width)"
              >
                {enterprises.map((e) => (
                  <SelectItem
                    key={e.id}
                    value={e.id}
                    className="[&>span:first-child]:min-w-0 [&>span:first-child]:whitespace-normal [&>span:first-child]:wrap-anywhere"
                  >
                    {e.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </div>
      </div>
      {enterprise && !canManage(enterprise.role) ? (
        <section role="status" className="space-y-1 rounded-xl border bg-card p-4 text-sm">
          <h2 className="font-semibold wrap-anywhere">Ваша роль в «{enterprise.name}» — Пользователь</h2>
          <p className="text-muted-foreground">
            Настраивать полномочия отделов и должностей могут только владелец и администратор предприятия.
          </p>
        </section>
      ) : enterprise ? (
        <Tabs
          value={kind}
          onValueChange={(v) => {
            setKind(v as Kind);
            setInitial("");
          }}
        >
          <TabsList aria-label="Источник полномочий">
            {(["departments", "positions"] as const).map((v) => (
              <TabsTrigger key={v} disabled={(locked || !!origin) && kind !== v} value={v}>
                {v === "positions" ? "Должности" : "Отделы"}
              </TabsTrigger>
            ))}
          </TabsList>
          <Catalog
            key={enterprise.id + kind}
            enterprise={enterprise}
            kind={kind}
            initial={initial}
            locked={locked}
            onLock={setLocked}
            back={back}
            fromCard={!!origin}
          />
        </Tabs>
      ) : (
        <p role="alert">Предприятие недоступно.</p>
      )}
    </div>
  );
}

function Catalog({
  enterprise,
  kind,
  initial,
  locked,
  onLock,
  back,
  fromCard,
}: {
  enterprise: Enterprise;
  kind: Kind;
  initial: string;
  locked: boolean;
  onLock: (v: boolean) => void;
  back: (saved?: boolean) => void;
  fromCard: boolean;
}) {
  const job = kind === "positions";
  const [selected, select] = useState(initial);
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const sameList = params.get("enterprise") === enterprise.id && params.get("kind") === kind;
  const [search, find] = useState<string>(sameList ? (location.state?.search ?? "") : "");
  const [status, filter] = useState(
    sameList && ["all", "archived"].includes(params.get("status") ?? "") ? params.get("status")! : "active",
  );
  const [offset, page] = useState(sameList ? Number(params.get("offset")) || 0 : 0);
  const [collapsed, fold] = useState<Set<string>>();
  const [searchFolded, foldSearch] = useState(new Set<string>());
  const [notice, notify] = useState("");
  const input = useRef<HTMLInputElement>(null);

  // Replace this entry so reload keeps the editor without adding a Back step per click.
  useEffect(() => {
    if (locked || fromCard) return;
    const next = new URLSearchParams({ enterprise: enterprise.id, kind });
    if (selected) next.set("object", selected);
    if (status !== "active") next.set("status", status);
    if (offset) next.set("offset", String(offset));
    if (next.toString() !== params.toString() || search !== (location.state?.search ?? "")) {
      setParams(next, {
        replace: true,
        state: {
          ...location.state,
          accessEditorKey: location.state?.accessEditorKey ?? location.key,
          search,
        },
        preventScrollReset: true,
      });
    }
  }, [
    enterprise.id,
    kind,
    selected,
    status,
    offset,
    search,
    locked,
    fromCard,
    params,
    setParams,
    location.key,
    location.state,
  ]);
  function searchFor(value: string) {
    find(value);
    foldSearch(new Set());
    page(0);
    select("");
    notify("");
  }
  const root = "/api/v2/enterprises/" + enterprise.id + "/" + kind;
  const args = new URLSearchParams({ status, search, limit: "25", offset: String(offset) });
  const list = useQuery({
    queryKey: ["positions", enterprise.id, status, search, offset],
    queryFn: ({ signal }) => api<components["schemas"]["WorkPositionPage"]>(root + "?" + args, { signal }),
    enabled: job,
  });
  const tree = useQuery({
    queryKey: ["catalog", enterprise.id, root],
    queryFn: ({ signal }) => api<components["schemas"]["CatalogList"]>(root + "?status=all", { signal }),
    enabled: !job,
  });
  const all = tree.data?.items ?? [];
  const allowed = (d: Department) => status === "all" || d.effectiveArchived === (status === "archived");
  const current = job ? list : tree;
  const byId = new Map(all.map((d) => [d.id, d]));
  const visible = new Set<string>();
  if (search)
    for (const d of all) {
      if (!allowed(d) || !d.name.toLocaleLowerCase().includes(search.toLocaleLowerCase())) continue;
      let it: Department | undefined = d;
      while (it && !visible.has(it.id)) {
        visible.add(it.id);
        it = it.parentId ? byId.get(it.parentId) : undefined;
      }
    }
  const folded = search ? searchFolded : (collapsed ?? new Set(all.map((d) => d.id)));
  if (!search && !collapsed && selected) {
    let parent = byId.get(selected)?.parentId;
    while (parent && folded.delete(parent)) parent = byId.get(parent)?.parentId;
  }
  const rows = departmentRows(search ? all.filter((d) => visible.has(d.id)) : all, status, folded).rows;
  const detail = useQuery({
    queryKey: ["positions", enterprise.id, "detail", selected],
    queryFn: ({ signal }) => api<CatalogObject>(root + "/" + selected, { signal }),
    enabled: job && !!selected && !list.data?.items.some((o) => o.id === selected),
  });
  const department = selected ? byId.get(selected) : rows[0]?.item;
  const position = selected
    ? (list.data?.items.find((i) => i.id === selected) ?? detail.data)
    : list.data?.items[0];
  const item = job ? position : department && { ...department, archived: department.effectiveArchived };
  const fixed = locked || fromCard;
  function done(p: CatalogObject) {
    const moved = item?.id === p.id && item.archived !== p.archived;
    const hidden = moved && status !== "all";
    if (!moved) {
      find("");
      page(0);
      if (status === "archived") filter("active");
    } else if (hidden && offset && !list.data?.items.length) {
      page(offset - 25);
    }
    select(hidden ? "" : p.id);
    notify(moved ? `Должность «${p.name}» ${p.archived ? "перемещена в архив" : "восстановлена"}` : "");
  }
  function toggleBranch(id: string) {
    const next = new Set(folded);
    if (!next.delete(id)) next.add(id);
    if (search) foldSearch(next);
    else fold(next);
  }
  function option(o: CatalogObject, branch = false) {
    return (
      <button
        type="button"
        disabled={fixed}
        aria-pressed={item?.id === o.id}
        onClick={() => {
          notify("");
          if (branch && (folded.has(o.id) || item?.id === o.id)) toggleBranch(o.id);
          select(o.id);
        }}
        className={`min-w-0 flex-1 select-none [-webkit-user-select:none] cursor-pointer min-h-8 rounded-md px-2 py-1 text-left text-sm font-medium wrap-anywhere aria-pressed:text-primary disabled:cursor-default disabled:opacity-50 ${job ? "enabled:hover:bg-accent aria-pressed:bg-accent" : ""}`}
      >
        {o.name}
        {o.archived && " · Архив"}
      </button>
    );
  }
  return (
    <div className="grid items-start gap-4 lg:grid-cols-[315px_minmax(0,1fr)]">
      <section className="min-w-0 space-y-3 rounded-xl border bg-card p-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-semibold">{job ? "Справочник должностей" : "Отделы"}</h2>
          {job && <PositionActions disabled={fixed} enterprise={enterprise.id} done={done} />}
        </div>
        <fieldset className="min-w-0 space-y-2" disabled={fixed}>
          <div className="relative">
            <Search className="absolute top-1/2 -translate-y-1/2 left-2 size-4 text-muted-foreground" />
            <Input
              ref={input}
              className="h-8 py-1 px-8"
              type="text"
              role="searchbox"
              onKeyDown={(e) => {
                if (e.key === "Escape") searchFor("");
              }}
              aria-label={job ? "Поиск должностей" : "Поиск отделов"}
              placeholder={job ? "Поиск должностей" : "Поиск отделов"}
              value={search}
              onChange={(e) => searchFor(e.target.value)}
            />
            {search && (
              <Button
                aria-label="Очистить поиск"
                type="button"
                className="absolute right-0 top-0 text-primary hover:bg-transparent dark:hover:bg-transparent hover:text-primary hover:[&_svg]:stroke-[2.5]"
                variant="ghost"
                size="icon-sm"
                onClick={() => {
                  searchFor("");
                  input.current?.focus();
                }}
              >
                <X />
              </Button>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-1 text-sm">
            <span className="text-muted-foreground">Состояние:</span>
            <ArchiveFilter
              variant="inline"
              disabled={fixed}
              value={status}
              onChange={(v) => {
                filter(v);
                notify("");
                fold(undefined);
                foldSearch(new Set());
                select("");
                page(0);
              }}
            />
          </div>
        </fieldset>
        {notice && (
          <p role="status" className="text-sm text-primary wrap-anywhere">
            {notice}
          </p>
        )}
        <div className="enterprise-ui max-h-60 overflow-auto lg:max-h-[60vh]">
          {current.isPending ? (
            <Busy />
          ) : current.error ? (
            <>
              <ErrorMessage error={current.error} />
              <Button onClick={() => current.refetch()}>Повторить</Button>
            </>
          ) : job ? (
            list.data?.items.map((o) => (
              <div key={o.id} className="flex not-last:pb-px">
                {option(o)}
              </div>
            ))
          ) : (
            <div className="department-tree">
              {rows.map(({ item: d, depth, last, guides, hasChildren, hiddenParentPath }) => (
                <div
                  key={d.id}
                  className="department-node pt-0! pb-px! last:pb-0!"
                  style={{ "--depth": depth } as CSSProperties}
                >
                  {guides.map((level) => (
                    <span
                      key={level}
                      className="department-guide"
                      style={{ "--guide-level": level } as CSSProperties}
                    />
                  ))}
                  {depth > 0 && <span className={"department-branch" + (last ? " last" : "")} />}
                  <div
                    className={`flex min-w-32 items-center rounded-md has-aria-pressed:bg-accent ${fixed ? "" : "hover:bg-accent"}`}
                    style={{ marginInlineStart: "calc(var(--depth) * var(--department-indent))" }}
                  >
                    {option(
                      {
                        ...d,
                        archived: d.effectiveArchived,
                        name: hiddenParentPath ? d.name + " · " + hiddenParentPath : d.name,
                      },
                      hasChildren,
                    )}
                    {hasChildren ? (
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        className={`hover:bg-transparent aria-expanded:bg-transparent dark:hover:bg-transparent hover:text-primary ${item?.id === d.id ? "text-primary aria-expanded:text-primary" : ""}`}
                        disabled={fixed}
                        aria-label={(folded.has(d.id) ? "Развернуть " : "Свернуть ") + d.name}
                        aria-expanded={!folded.has(d.id)}
                        onClick={() => toggleBranch(d.id)}
                      >
                        {folded.has(d.id) ? <ChevronRight /> : <ChevronDown />}
                      </Button>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          )}
          {current.isSuccess && !(job ? list.data?.items.length : rows.length) && (
            <p className="text-sm text-muted-foreground">
              {search
                ? "Ничего не найдено"
                : status === "archived"
                  ? "Архив пуст"
                  : job
                    ? "Должностей пока нет"
                    : "Отделов пока нет"}
            </p>
          )}
        </div>
        {job && list.data && list.data.total > 25 && (
          <div className="flex justify-between">
            <Button
              size="sm"
              disabled={fixed || !offset}
              onClick={() => {
                page(offset - 25);
                select("");
              }}
            >
              Назад
            </Button>
            <Button
              size="sm"
              disabled={fixed || offset + 25 >= list.data.total}
              onClick={() => {
                page(offset + 25);
                select("");
              }}
            >
              Далее
            </Button>
          </div>
        )}
      </section>
      <section className="min-w-0 rounded-xl border bg-card p-4 pb-3 text-sm">
        {item ? (
          <PolicyEditor
            key={item.id}
            kind={kind}
            item={item}
            enterprise={enterprise}
            onLock={(active) => {
              if (active) select(item.id);
              onLock(active);
            }}
            onPosition={done}
            onSaved={() => back(true)}
            onCancel={() => back()}
          />
        ) : detail.error ? (
          <ErrorMessage error={detail.error} />
        ) : (
          <p className="text-muted-foreground">{job ? "Выберите должность" : "Выберите отдел"}</p>
        )}
      </section>
    </div>
  );
}
