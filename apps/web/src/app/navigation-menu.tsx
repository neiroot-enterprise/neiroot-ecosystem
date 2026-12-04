import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type MouseEvent } from "react";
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
  const suppressionUntil = useRef(0);
  const suppressedSource = useRef<{ list: string; id: string } | null>(null);
  const scrollFrame = useRef(0);
  const scrollSpeed = useRef(0);
  const scrollElement = useRef<HTMLElement | null>(null);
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
    setMessage(`Перемещение: ${name}. Используйте стрелки, Enter для сохранения, Escape для отмены.`);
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
        menuRef.current?.querySelector<HTMLElement>(selector)?.focus();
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
        requestAnimationFrame(() => { element.focus(); element.scrollIntoView({ block: "nearest" }); });
      }
    }
  };
  const source = (list: string, id: string, name: string) => ({
    draggable: false,
    onContextMenu: (event: MouseEvent) => { if (enabled) event.preventDefault(); },
    "aria-describedby": enabled ? "navigation-move-help" : undefined,
    onKeyDown: (event: KeyboardEvent) => keyboard(event, list, id, name),
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      if (event.button !== 0 || !event.isPrimary || !enabled || pendingRef.current.has(list) || transferRef.current) return;
      if ((event.target as HTMLElement).closest('[data-sidebar="menu-action"]')) return;
      cancelPointer.current?.();
      const x = event.clientX, y = event.clientY;
      const row = event.currentTarget.closest<HTMLElement>(`[data-nav-list="${list}"][data-nav-id="${id}"]`);
      if (!row) return;
      let active = false, ghost: HTMLElement | null = null;
      const bounds = row.getBoundingClientRect();
      const oldCursor = document.body.style.cursor, oldSelect = document.body.style.userSelect;
      const dragStyle = document.createElement('style');
      dragStyle.textContent = '* { cursor: grabbing !important; }';
      const touchMove = (e: TouchEvent) => { if (active) e.preventDefault(); };
      const cleanup = () => {
        clearTimeout(timer); window.removeEventListener('pointermove', moving); window.removeEventListener('pointerup', released);
        window.removeEventListener('pointercancel', cancelled); window.removeEventListener('keydown', escape); window.removeEventListener('blur', cancelled);
        window.removeEventListener('touchmove', touchMove); dragStyle.remove(); ghost?.remove(); document.body.style.cursor = oldCursor; document.body.style.userSelect = oldSelect;
        cancelPointer.current = null;
      };
      const done = (commit: boolean) => { cleanup(); if (active) { suppressionUntil.current = Date.now() + 400; finish(commit); } };
      const cancelled = () => done(false);
      const released = (e: globalThis.PointerEvent) => { if (e.pointerId === event.pointerId) done(active); };
      const escape = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); done(false); } };
      const moving = (e: globalThis.PointerEvent) => {
        if (e.pointerId !== event.pointerId) return;
        if (!active) { if (Math.hypot(e.clientX-x,e.clientY-y)>8) cleanup(); return; }
        e.preventDefault();
        if (ghost) { ghost.style.left = `${bounds.left+e.clientX-x}px`; ghost.style.top = `${bounds.top+e.clientY-y}px`; }
        scroll(e);
        const current = transferRef.current;
        if (!current) return;
        const rows = [...(menuRef.current?.querySelectorAll<HTMLElement>(`[data-nav-list="${list}"]`) ?? [])];
        const others = rows.filter(el => el.dataset.navId !== id);
        const index = others.filter(el => { const r=el.getBoundingClientRect(); return e.clientY > r.top+r.height/2; }).length;
        const items = move(current.items,id,index);
        if (items.join() !== current.items.join()) {
          const before = new Map(rows.map(el=>[el.dataset.navId,el.getBoundingClientRect().top]));
          changeTransfer({...current,items});
          requestAnimationFrame(()=> { for (const el of rows) { const delta=(before.get(el.dataset.navId) ?? 0)-el.getBoundingClientRect().top; if(delta && !matchMedia('(prefers-reduced-motion: reduce)').matches) el.animate([{transform:`translateY(${delta}px)`},{transform:'translateY(0)'}],{duration:160,easing:'ease-out'}); } });
        }
      };
      const timer = window.setTimeout(()=> {
        if (!begin(list,id,name,false)) { cleanup(); return; }
        active = true; document.head.append(dragStyle); suppressedSource.current={list,id}; suppressionUntil.current=Infinity;
        ghost = row.cloneNode(true) as HTMLElement;
        ghost.removeAttribute('id'); ghost.querySelectorAll('[id]').forEach(el=>el.removeAttribute('id'));
        ghost.setAttribute('aria-hidden','true'); ghost.inert=true;
        Object.assign(ghost.style,{position:'fixed',left:`${bounds.left}px`,top:`${bounds.top}px`,width:`${bounds.width}px`,height:`${bounds.height}px`,pointerEvents:'none',zIndex:'100',listStyle:'none',background:'var(--sidebar)',color:'var(--sidebar-foreground)',borderRadius:'8px',boxShadow:'0 8px 24px #0003',opacity:'0.95'});
        ghost.classList.add('navigation-drag-preview'); document.body.append(ghost);
        document.body.style.cursor='grabbing'; document.body.style.userSelect='none';
      },500);
      window.addEventListener('touchmove',touchMove,{passive:false}); window.addEventListener('pointermove',moving,{passive:false}); window.addEventListener('pointerup',released);
      window.addEventListener('pointercancel',cancelled); window.addEventListener('keydown',escape); window.addEventListener('blur',cancelled);
      cancelPointer.current=cancelled;
    },
  });
  const target = (list: string, id: string) => ({
    "data-nav-list": list,
    "data-nav-id": id,
    "aria-busy": pending.has(list),
    className: transfer?.list === list && transfer.id === id ? (transfer.keyboard ? "outline outline-2 outline-primary outline-offset-1 rounded-md bg-sidebar-accent" : "opacity-0") : undefined,
  });
  const handle = (list: string, id: string, name: string) => base && !isMobile && (
    <Button variant="ghost" size="icon-xs" type="button" disabled={!enabled || pending.has(list)} focusableWhenDisabled={pending.has(list)}
      aria-label={`Переместить ${list === "modules" ? "модуль" : "раздел"} «${name}»`}
      data-move-list={list} data-move-id={id} {...source(list, id, name)}
      onClick={event => { event.preventDefault(); event.stopPropagation(); if (!transferRef.current) begin(list, id, name, true); }}
      className={`absolute top-0.5 z-10 cursor-grab opacity-0 focus-visible:opacity-100 disabled:cursor-default active:cursor-grabbing ${list === "modules" ? "right-7 group-hover/menu-item:opacity-100" : "right-0 group-hover/menu-sub-item:opacity-100"}`}>
      <GripVertical className="size-3.5" />
    </Button>
  );
  const scroll = (event: { clientY: number }) => {
    if (!transferRef.current || transferRef.current.keyboard) return;
    const element = menuRef.current?.closest<HTMLElement>('[data-slot="sidebar-content"]');
    if (!element) return;
    scrollElement.current = element;
    const bounds = element.getBoundingClientRect();
    scrollSpeed.current = event.clientY < bounds.top + 40 ? -8 : event.clientY > bounds.bottom - 40 ? 8 : 0;
    if (!scrollSpeed.current) { stopScroll(); return; }
    if (!scrollFrame.current) {
      const tick = () => { scrollElement.current?.scrollBy(0, scrollSpeed.current); scrollFrame.current = requestAnimationFrame(tick); };
      scrollFrame.current = requestAnimationFrame(tick);
    }
  };

  return <>
    <p id="navigation-move-help" className="sr-only">Пробел — начать перемещение, стрелки — изменить позицию, Enter — сохранить, Escape — отменить.</p>
    <p className="sr-only" role="status" aria-live="polite">{message}</p>
    {compact && (error || query.isError) && <SidebarMenuButton tooltip={error || "Не удалось загрузить личный порядок меню. Нажмите, чтобы повторить."} aria-label={error || "Повторить загрузку личного порядка меню"} className="text-destructive" onClick={() => { if (query.isError) void query.refetch(); }}><TriangleAlert /><span>Ошибка порядка меню</span></SidebarMenuButton>}
    {(error || query.isError) && <div role="alert" className="p-2 text-xs text-destructive group-data-[collapsible=icon]:sr-only">
      {error || "Не удалось загрузить личный порядок меню."}
      {query.isError && <Button variant="link" size="xs" onClick={() => void query.refetch()}>Повторить</Button>}
    </div>}
    <SidebarMenu ref={menuRef} className="gap-px" aria-label="Модули"
      onClickCapture={event => {
        const source = suppressedSource.current;
        if (!source || Date.now() >= suppressionUntil.current) return;
        const row = (event.target as HTMLElement).closest(`[data-nav-list="${source.list}"]`);
        if (row?.getAttribute("data-nav-id") === source.id) { event.preventDefault(); event.stopPropagation(); }
      }}>
      {order("modules").map(id => {
        const module = modules.find(module => module.id === id)!;
        const Icon = module.icon;
        const open = openModule === id;
        return <SidebarMenuItem key={id} {...target("modules", id)}>
          <Collapsible open={open} onOpenChange={next => { if (!transferRef.current) setOpenModule(next ? id : ""); }}>
            <SidebarMenuButton tooltip={module.name} data-module-button={id} isActive={id === selectedId}
              {...source("modules", id, module.name)}
              className="pr-14 group-data-[collapsible=icon]:pr-2 group-has-[[data-sidebar=menu-action]:hover]/menu-item:bg-sidebar-accent group-has-[[data-sidebar=menu-action]:hover]/menu-item:text-sidebar-accent-foreground"
              onClick={() => { if (transferRef.current) return; if (compact) { setOpenModule(id); onFollow(`/${id}/${order(id)[0]}`); } else setOpenModule(open ? "" : id); }}>
              <Icon /><span>{module.name}</span>
            </SidebarMenuButton>
            {!compact && handle("modules", id, module.name)}
            <CollapsibleTrigger render={<SidebarMenuAction className="hover:bg-transparent hover:text-sidebar-accent-foreground" aria-label={open ? "Свернуть раздел" : "Раскрыть раздел"} aria-expanded={open} />}>
              <ChevronDown className={open ? "rotate-180 transition-transform" : "transition-transform"} />
            </CollapsibleTrigger>
            <CollapsibleContent><SidebarMenuSub>
              {order(id).map(section => {
                const name = module.sections.find(([key]) => key === section)![1];
                const SectionIcon = sectionIcons[section];
                const active = selectedId === id && sectionId === section;
                return <SidebarMenuSubItem key={section} {...target(id, section)}>
                  <SidebarMenuSubButton {...source(id, section, name)} isActive={active} aria-current={active ? "page" : undefined}
                    className={tenantId ? "md:pr-6" : cn("h-auto min-h-7 py-1 [&>span:last-child]:whitespace-normal!", personalNavigation && !isMobile && "pr-6")}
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
