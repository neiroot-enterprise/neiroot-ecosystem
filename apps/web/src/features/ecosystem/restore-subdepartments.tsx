import { useId, useState } from "react";
import { ChevronRight, Search } from "lucide-react";
import type { components } from "@/shared/api/schema.gen";
import { Input } from "@/shared/ui/input";

type Subdepartment = components["schemas"]["RestoreSubdepartment"];

export function RestoreSubdepartments({ items }: { items?: Subdepartment[] }) {
  if (!items?.length) return null;
  return <div className="mt-3 border-t pt-3">
    <h3 className="font-semibold">Подотделы</h3>
    <Group rows={items.filter(item => !item.remainsArchived)} archived={false} />
    <Group rows={items.filter(item => item.remainsArchived)} archived />
  </div>;
}

function Group({ rows, archived }: { rows: Subdepartment[]; archived: boolean }) {
  const id = useId();
  const collapsible = rows.length > 3;
  const [open, setOpen] = useState(!collapsible);
  const [query, setQuery] = useState("");
  if (!rows.length) return null;
  const title = archived ? "Останутся в архиве" : "Восстановятся";
  const heading = <>
    <span className="font-medium">{title}</span>
    <span className={"rounded-md px-1.5 text-xs font-medium " +
      (archived ? "bg-amber-100 dark:bg-amber-950" : "bg-muted")}>{rows.length}</span>
  </>;
  const term = query.trim().toLocaleLowerCase("ru");
  const matches = term ? rows.filter(row => row.path.some(name => name.toLocaleLowerCase("ru").includes(term))) : rows;
  return <section className="mt-2">
    <div className={archived ? "text-amber-800 dark:text-amber-300" : ""}>
      {collapsible ? <button type="button" className="flex min-h-8 w-full items-center gap-2 rounded-md text-left hover:bg-muted"
        aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
        {heading}
        <ChevronRight className={"mr-1 ml-auto size-4 " + (open ? "rotate-90" : "")} />
      </button> : <div className="flex items-center gap-2">{heading}</div>}
    </div>
    <div id={id} hidden={!open}>
      {open && <>
        {rows.length >= 9 && <div className="relative my-1">
          <Input className="h-8 pl-8 text-sm" aria-label={`Найти подотдел в группе «${title}»`}
            placeholder="Найти подотдел" value={query} onChange={event => setQuery(event.target.value)}
            onKeyDown={event => { if (event.key === "Enter") event.preventDefault(); }} />
          <Search className="pointer-events-none absolute top-2 left-2 size-4 text-muted-foreground" />
        </div>}
        <ul className={"text-[13px] wrap-anywhere text-muted-foreground " + (collapsible ? "divide-y" : "mt-0.5")}>
          {matches.map(row => <li className={collapsible ? "py-1.5" : ""} key={row.id}>{row.path.join(" › ")}</li>)}
          {!matches.length && <li role="status">Ничего не найдено</li>}
        </ul>
      </>}
    </div>
    {archived && <p className="mt-0.5 text-[13px] text-muted-foreground">
      {rows.length === 1 ? "Этот подотдел архивировали отдельно." : "Эти ветки архивировали отдельно."}
    </p>}
  </section>;
}
