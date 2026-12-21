import "./navigation-menu.css";
import { containsPoint, holdDrag, reorderAnimation } from "@/shared/ui/hold-drag";
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, GripVertical, TriangleAlert } from "lucide-react";
import { api } from "@/shared/api/client";
import type { components } from "@/shared/api/schema.gen";
import { cn } from "@/shared/lib/utils";
import { Button } from "@/shared/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/shared/ui/collapsible";
import { SidebarMenu, SidebarMenuItem, SidebarMenuButton, SidebarMenuAction, SidebarMenuSub, SidebarMenuSubItem, SidebarMenuSubButton, useSidebar } from "@/shared/ui/sidebar";
import { completeOrder, modules, sectionIcons } from "./navigation-model";

type Preferences = components["schemas"]["NavigationPreferences"];
type Order = components["schemas"]["NavigationOrder"];
type Transfer = { list: string; id: string; name: string; items: string[]; original: string[]; keyboard: boolean };
const defaultSections = Object.fromEntries(modules.map(module => [module.id, module.sections.map(([id]) => id)]));
const defaults: Preferences = { modules: modules.map(module => module.id), sections: defaultSections };

const fromV1Module = (id: string) => id === "company" ? "ecosystem" : id;
const toV1Module = (id: string) => id === "ecosystem" ? "company" : id;

function move(items: string[], id: string, to: number): string[] {
  const result = items.filter(item => item !== id);
  result.splice(Math.max(0, Math.min(to, result.length)), 0, id);
  return result;
}

export function NavigationMenu({ subject, tenantId, personalNavigation, selectedId, sectionId, onFollow }: {
  subject: string; tenantId?: string; personalNavigation?: boolean; selectedId?: string; sectionId: string; onFollow: (path: string) => void;
}) {
  const { state, isMobile, setOpenMobile } = useSidebar();
  const compact = state === "collapsed" && !isMobile;
  const client = useQueryClient();
  const base = personalNavigation ? "/api/v2/me/navigation"
    : tenantId ? `/api/v1/tenants/${tenantId}/me/navigation` : undefined;
  const key = ["navigation", subject, base];
  const fromAPI = personalNavigation ? (id: string) => id : fromV1Module;
  const toAPI = personalNavigation ? (id: string) => id : toV1Module;
  const query = useQuery({
    queryKey: key,
    enabled: Boolean(base),
    queryFn: async ({ signal }) => {
      if (!base) return defaults;
      const { modules, sections } = await api<Preferences>(base, { signal });
      return {
        modules: modules.map(fromAPI),
        sections: Object.fromEntries(Object.entries(sections).map(([id, items]) => [fromAPI(id), items])),
      };
    },
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const [openModule, setOpenModule] = useState(selectedId ?? "");
  const [overrides, setOverrides] = useState<Record<string, string[]>>({});
  const [pending, setPending] = useState<Set<string>>(new Set());
  const pendingRef = useRef(new Set<string>());
  const [transfer, setTransfer] = useState<Transfer | null>(null);
  const transferRef = useRef<Transfer | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const menuRef = useRef<HTMLUListElement>(null);
  const scrollFrame = useRef(0);
  const scrollSpeed = useRef(0);
  const afterScroll = useRef<() => void>(() => {});
  const mounted = useRef(true);
  const cancelPointer = useRef<(() => void) | null>(null);
  const preferences = query.data ?? defaults;
  const available = (list: string) => list === "modules" ? defaults.modules : defaultSections[list];
  const order = (list: string): string[] => {
    if (transfer?.list === list) return transfer.items;
    if (overrides[list]) return overrides[list];
    return completeOrder(list === "modules" ? preferences.modules : preferences.sections[list], available(list));
  };
  const enabled = Boolean(base) && query.isSuccess && !query.isFetching;
  const stopScroll = () => { cancelAnimationFrame(scrollFrame.current); scrollFrame.current = 0; scrollSpeed.current = 0; };
  const changeTransfer = (next: Transfer | null) => { transferRef.current = next; setTransfer(next); };
  useEffect(() => { if (selectedId) setOpenModule(selectedId); }, [selectedId, sectionId]);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; cancelPointer.current?.(); cancelAnimationFrame(scrollFrame.current); transferRef.current = null; };
  }, []);
  useEffect(() => { cancelPointer.current?.(); changeTransfer(null); stopScroll(); }, [isMobile, compact, selectedId, sectionId]);

  const save = async (list: string, items: string[]) => {
    if (!base || pendingRef.current.has(list)) return;
    pendingRef.current.add(list);
    setPending(new Set(pendingRef.current));
    setOverrides(previous => ({ ...previous, [list]: items }));
    setError("");
    setMessage("");
    try {
      const isModuleList = list === "modules";
      const response = await api<Order>(isModuleList ? `${base}/modules` : `${base}/modules/${toAPI(list)}/sections`, {
        method: "PUT",
        body: JSON.stringify({ items: isModuleList ? items.map(toAPI) : items }),
      });
      if (!mounted.current) return;
      client.setQueryData<Preferences>(key, previous => {
        const current = previous ?? defaults;
        return isModuleList ? { ...current, modules: response.items.map(fromAPI) } : { ...current, sections: { ...current.sections, [list]: response.items } };
      });
      setMessage("Порядок меню сохранён.");
    } catch {
      if (mounted.current) { setError("Не удалось сохранить порядок меню. Восстановлен предыдущий порядок. Повторите перемещение."); setMessage("Перемещение не сохранено."); }
    } finally {
      pendingRef.current.delete(list);
      if (mounted.current) {
        setPending(new Set(pendingRef.current));
        setOverrides(previous => { const next = { ...previous }; delete next[list]; return next; });
      }
    }
  };
  const begin = (list: string, id: string, name: string, keyboard: boolean) => {
    if (!enabled || pendingRef.current.has(list) || transferRef.current) return false;
    const items = order(list);
    changeTransfer({ list, id, name, items, original: items, keyboard });
    setMessage(keyboard ? `Перемещение: ${name}. Используйте стрелки, Enter для сохранения, Escape для отмены.` : `Перемещение: ${name}. Отпустите в списке для сохранения или за его пределами для отмены.`);
    return true;
  };
  const finish = (commit: boolean) => {
    const current = transferRef.current;
    stopScroll();
    if (!current) return;
    changeTransfer(null);
    if (current.keyboard) {
      requestAnimationFrame(() => {
        const selector = compact && current.list === "modules" ? `[data-module-button="${current.id}"]` : `[data-move-list="${current.list}"][data-move-id="${current.id}"]`;
        // A later gesture or Tab may already have moved focus before this frame.
        if (!transferRef.current && document.activeElement === document.body) {
          menuRef.current?.querySelector<HTMLElement>(selector)?.focus();
        }
      });
    }
    if (commit && current.items.join() !== current.original.join()) void save(current.list, current.items);
    else setMessage(commit ? "Порядок не изменился." : "Перемещение отменено.");
  };
  const keyboard = (event: KeyboardEvent, list: string, id: string, name: string) => {
    const current = transferRef.current;
    if (!current) {
      if (event.code === "Space" && enabled && !pendingRef.current.has(list)) { event.preventDefault(); event.stopPropagation(); begin(list, id, name, true); }
      return;
    }
    if (!current.keyboard || current.list !== list || current.id !== id) return;
    if (["ArrowUp", "ArrowDown", "Enter", "Escape", "Tab", " "].includes(event.key)) {
      event.preventDefault(); event.stopPropagation();
      if (event.key === "Enter") finish(true);
      else if (event.key === "Escape" || event.key === "Tab") finish(false);
      else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
        const items = move(current.items, id, current.items.indexOf(id) + (event.key === "ArrowUp" ? -1 : 1));
        changeTransfer({ ...current, items });
        setMessage(`${name}: позиция ${items.indexOf(id) + 1} из ${items.length}.`);
        const element = event.currentTarget as HTMLElement;
        requestAnimationFrame(() => {
          const active = transferRef.current;
          if (!active?.keyboard || active.list !== list || active.id !== id) return;
          if (document.activeElement === document.body) element.focus();
          if (document.activeElement === element) element.scrollIntoView({ block: "nearest" });
        });
      }
    }
  };
  const source = (list: string, id: string, name: string) => ({
    draggable: false,
    "aria-describedby": enabled ? "navigation-move-help" : undefined,
    onKeyDown: (event: KeyboardEvent) => keyboard(event, list, id, name),
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      if (event.button !== 0 || !event.isPrimary || !enabled || pendingRef.current.has(list) || transferRef.current) return;
      if ((event.target as HTMLElement).closest('[data-sidebar="menu-action"]')) return;
      cancelPointer.current?.();
      const row = event.currentTarget.closest<HTMLElement>(`[data-nav-list="${list}"][data-nav-id="${id}"]`);
      if (!row) return;
      const group = row.parentElement;
      if (!group) return;
      const viewport = row.closest('[data-slot="sidebar-content"]');
      const inside = (e: globalThis.PointerEvent) => containsPoint(viewport, e) && containsPoint(group, e);
      const animation = reorderAnimation();
      const update = (e: globalThis.PointerEvent) => {
        const current = transferRef.current;
        if (!current) return;
        if (!inside(e)) {
          stopScroll();
          animation.stop();
          if (current.items !== current.original) changeTransfer({ ...current, items: current.original });
          return;
        }
        const rows = Array.from(group.querySelectorAll<HTMLElement>(`[data-nav-list="${list}"]`));
        const index = rows.filter(el => {
          if (el === row) return false;
          const r = el.getBoundingClientRect();
          const offset = getComputedStyle(el).transform;
          const dy = offset === "none" ? 0 : new DOMMatrixReadOnly(offset).m42;
          return e.clientY > r.top - dy + r.height / 2;
        }).length;
        if (index !== current.items.indexOf(id)) {
          const items = move(current.items, id, index);
          animation.run(rows, () => changeTransfer({ ...current, items }));
        }
      };
      cancelPointer.current = holdDrag(event, row, {
        returnOutline: row.querySelector<HTMLElement>(".navigation-entry") ?? row,
        immediate: event.currentTarget.hasAttribute("data-move-id"),
        start() {
          if (!begin(list, id, name, false)) return null;
          const ghost = row.cloneNode(true) as HTMLElement;
          ghost.querySelector('[data-slot="collapsible-content"]')?.remove();
          ghost.querySelector('[aria-expanded="true"]')?.setAttribute("aria-expanded", "false");
          ghost.classList.add("navigation-drag-preview");
          Object.assign(ghost.style, { listStyle: "none", background: "var(--sidebar)", color: "var(--sidebar-foreground)", opacity: "0.95" });
          return ghost;
        },
        move(e) {
          update(e);
          if (inside(e)) scroll(e, () => update(e));
        },
        finish(release) {
          animation.stop();
          finish(!!release && inside(release));
        },
      });
    },
  });
  const target = (list: string, id: string) => ({
    "data-nav-list": list,
    "data-nav-id": id,
    "aria-busy": pending.has(list),
    className: transfer?.list === list && transfer.id === id ? (transfer.keyboard ? "outline outline-2 outline-primary outline-offset-1 rounded-md bg-sidebar-accent" : "opacity-0") : undefined,
  });
  const handle = (list: string, id: string, name: string) => base && (
    <Button variant="ghost" size="icon-xs" type="button" disabled={!enabled || pending.has(list)} focusableWhenDisabled={pending.has(list)}
      aria-label={`Переместить ${list === "modules" ? "модуль" : "раздел"} «${name}»`}
      data-moving={transfer?.list === list && transfer.id === id ? "" : undefined}
      title="Перетащите, чтобы изменить порядок" data-move-list={list} data-move-id={id} {...source(list, id, name)}
      onClick={event => { event.preventDefault(); event.stopPropagation(); if (event.detail === 0 && !transferRef.current) begin(list, id, name, true); }}
      className={cn("navigation-grip absolute z-10 touch-none cursor-grab text-muted-foreground hover:text-sidebar-foreground disabled:cursor-default active:cursor-grabbing", list === "modules" ? "right-7 top-1" : "right-1 top-1/2 -translate-y-1/2")}>
      <GripVertical className="size-4" />
    </Button>
  );
  const scroll = (event: { clientY: number }, update: () => void) => {
    if (!transferRef.current || transferRef.current.keyboard) return;
    const element = menuRef.current?.closest<HTMLElement>('[data-slot="sidebar-content"]');
    if (!element) return;
    afterScroll.current = update;
    const bounds = element.getBoundingClientRect();
    scrollSpeed.current = event.clientY < bounds.top + 40 ? -8 : event.clientY > bounds.bottom - 40 ? 8 : 0;
    if (!scrollSpeed.current) { stopScroll(); return; }
    if (!scrollFrame.current) {
      const tick = () => {
        const previous = element.scrollTop;
        element.scrollBy(0, scrollSpeed.current);
        if (element.scrollTop === previous) { stopScroll(); return; }
        afterScroll.current();
        if (scrollSpeed.current) scrollFrame.current = requestAnimationFrame(tick);
      };
      scrollFrame.current = requestAnimationFrame(tick);
    }
  };

  return <>
    <p id="navigation-move-help" className="sr-only">Пробел — начать перемещение, стрелки — изменить позицию, Enter — сохранить, Escape — отменить.</p>
    <p className="sr-only" role="status" aria-live="polite">{error || query.isError ? "" : message}</p>
    {compact && (error || query.isError) && <SidebarMenuButton tooltip={error || "Не удалось загрузить личный порядок меню. Нажмите, чтобы повторить."} aria-label={error || "Повторить загрузку личного порядка меню"} className="text-destructive" onClick={() => { if (query.isError) void query.refetch(); }}><TriangleAlert /><span>Ошибка порядка меню</span></SidebarMenuButton>}
    {(error || query.isError) && <div role="alert" className="p-2 text-xs text-destructive group-data-[collapsible=icon]:sr-only">
      {error || "Не удалось загрузить личный порядок меню."}
      {query.isError && <Button variant="link" size="xs" onClick={() => void query.refetch()}>Повторить</Button>}
    </div>}
    <SidebarMenu
      ref={menuRef}
      data-reordering={transfer ? "" : undefined}
      className={cn("gap-px", personalNavigation && query.isLoading && "invisible")}
      aria-label="Модули"
    >
      {order("modules").map(id => {
        const module = modules.find(module => module.id === id)!;
        const Icon = module.icon;
        const open = openModule === id && !(transfer?.list === "modules" && transfer.id === id);
        return <SidebarMenuItem key={id} {...target("modules", id)}>
          <Collapsible open={open} onOpenChange={next => { if (!transferRef.current) setOpenModule(next ? id : ""); }}>
            <SidebarMenuButton tooltip={module.name} data-module-button={id} isActive={id === selectedId}
              {...source("modules", id, module.name)}
              className="navigation-entry pr-14 group-data-[collapsible=icon]:pr-2 group-has-[[data-sidebar=menu-action]:hover]/menu-item:bg-sidebar-accent group-has-[[data-sidebar=menu-action]:hover]/menu-item:text-sidebar-accent-foreground"
              onClick={() => { if (transferRef.current) return; if (compact) { setOpenModule(id); onFollow(`/${id}/${order(id)[0]}`); } else setOpenModule(open ? "" : id); }}>
              <Icon /><span>{module.name}</span>
            </SidebarMenuButton>
            {!compact && handle("modules", id, module.name)}
            <CollapsibleTrigger render={<SidebarMenuAction className="hover:bg-transparent hover:text-sidebar-accent-foreground [&[aria-expanded=true]>svg]:rotate-180" aria-label={open ? "Свернуть раздел" : "Раскрыть раздел"} aria-expanded={open} />}>
              <ChevronDown className="transition-transform" />
            </CollapsibleTrigger>
            <CollapsibleContent><SidebarMenuSub className="mr-0 pl-2 pr-0">
              {order(id).map(section => {
                const name = module.sections.find(([key]) => key === section)![1];
                const SectionIcon = sectionIcons[section];
                const active = selectedId === id && sectionId === section;
                return <SidebarMenuSubItem key={section} {...target(id, section)}>
                  <SidebarMenuSubButton {...source(id, section, name)} isActive={active} aria-current={active ? "page" : undefined}
                    className={cn("navigation-entry", !tenantId && "h-auto min-h-7 py-1 [&>span:last-child]:whitespace-normal!", (tenantId || personalNavigation) && "pr-7")}
                    render={<Link to={`/${id}/${section}`} draggable={false} onClick={() => { if (isMobile) setOpenMobile(false); }} />}>
                    <SectionIcon /><span>{name}</span>
                  </SidebarMenuSubButton>
                  {handle(id, section, name)}
                </SidebarMenuSubItem>;
              })}
            </SidebarMenuSub></CollapsibleContent>
          </Collapsible>
        </SidebarMenuItem>;
      })}
    </SidebarMenu>
  </>;
}
