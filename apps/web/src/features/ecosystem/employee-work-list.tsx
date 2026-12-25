import { useState, type ReactNode } from "react";
import type { components } from "@/shared/api/schema.gen";
import { formatPhone } from "@/shared/lib/phone";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { Card, CardContent } from "@/shared/ui/card";
import { TableCell, TableRow } from "@/shared/ui/table";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue, SelectGroup } from "@/shared/ui/select";

type Place = components["schemas"]["WorkPlace"];
type Status = components["schemas"]["WorkDisplayStatus"];
export type Options = components["schemas"]["WorkFilterOptions"];
export const workColumns = [
  { id: "enterprise", label: "Предприятия" },
  { id: "department", label: "Отдел" },
  { id: "position", label: "Должность" },
  { id: "phone", label: "Телефон" },
  { id: "email", label: "Электронная почта" },
  { id: "status", label: "Статус" },
] as const;

const labels: Record<Status, string> = {
  connected: "Подключён", pending: "Ожидает подключения", expired: "Ссылка истекла",
  declined: "Приглашение отклонено", revoked: "Приглашение отменено", error: "Ошибка подключения",
  suspended: "Доступ приостановлен", dismissed: "Уволен",
};
const filters = { working: "Работающие", ...labels, dismissed: "Уволенные", all: "Все" };

export function WorkFilterSelect({ label, value, items, change, mobile }: {
  mobile?: boolean;
  label: string; value: string; items: {value: string; label: string}[]; change: (value: string) => void;
}) {
  const groups = label === "Статус" ? [
    items.filter(item => item.value === "working"),
    items.filter(item => !["working", "dismissed", "all"].includes(item.value)),
    items.filter(item => ["dismissed", "all"].includes(item.value)),
  ] : [items];
  return <Select items={items} value={value} onValueChange={next => { if (next !== null) change(next); }}>
    <SelectTrigger aria-label={label} size="sm" className={mobile ? "w-full data-[size=sm]:h-11" : "max-w-full sm:max-w-52"}><SelectValue className="min-w-0 truncate block!" /></SelectTrigger>
    <SelectContent fitContent>{groups.map((group, i) => group.length ? <SelectGroup key={i} className={i ? "border-t" : ""}>
      {group.map(item => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
    </SelectGroup> : null)}</SelectContent>
  </Select>;
}

export function statusItems(options?: Options) {
  return (options?.statuses ?? ["working"]).map(value => ({ value, label: filters[value] }));
}

function StatusBadge({ status }: { status?: Status }) {
  if (!status) return null;
  const color = status === "connected" ? "bg-green-50 text-green-700 dark:bg-green-950 dark:text-green-300"
    : status === "pending" ? "bg-purple-50 text-purple-700 dark:bg-purple-950 dark:text-purple-300" : "";
  return <Badge variant={color || status === "dismissed" ? "secondary" : "destructive"}
    className={color} style={{height:"auto", whiteSpace:"normal"}}>{labels[status]}</Badge>;
}

function contacts(place: Place, kind: "phone" | "email") {
  return place.contacts?.filter(c => c.kind === kind).map(c =>
    <a key={c.id} className="block text-muted-foreground hover:underline" href={kind === "phone" ? "tel:" + c.value : "mailto:" + c.value}>
      {kind === "phone" ? formatPhone(c.value) : c.value}
    </a>);
}

export function WorkRows({ places, person, open, hidden, mobile }: {
  places: Place[]; person: ReactNode; open: ReactNode; hidden: string[]; mobile?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const visible = expanded ? places : places.slice(0, 2);
  const more = places.length > 2 && <Button variant="link" size="sm" aria-expanded={expanded}
    onClick={() => setExpanded(!expanded)}>{expanded ? "Свернуть" : "Ещё " + (places.length - 2)}</Button>;
  const columns = workColumns.filter(c => !hidden.includes(c.id));
  const common = hidden.includes("enterprise") && places.length > 1 && places[0].displayStatus &&
    places.every(p => p.displayStatus === places[0].displayStatus);
  const lines = visible.flatMap(place => {
    const assignments = place.assignments?.length ? place.assignments : [undefined];
    return assignments.map((assignment, index) => ({place, assignment, index, span: assignments.length}));
  });
  if (mobile) return <Card><CardContent className="grid gap-3 text-sm wrap-anywhere">
    {person}
    {visible.map(p => <div key={p.enterpriseId} className="grid gap-1 border-t pt-2">
      {!hidden.includes("enterprise") && <strong>{p.name}</strong>}
      {p.assignments?.map(a => <div key={a.id}>{[
        !hidden.includes("department") && a.department?.name,
        !hidden.includes("position") && a.position?.name,
      ].filter(Boolean).join(" · ")}</div>)}
      {!hidden.includes("status") && !common && p.displayStatus && <>
        {hidden.includes("enterprise") && places.length > 1 && <small>{p.name}</small>}
        <StatusBadge status={p.displayStatus} />
      </>}
      {!hidden.includes("phone") && contacts(p, "phone")}
      {!hidden.includes("email") && contacts(p, "email")}
    </div>)}
    {common && !hidden.includes("status") && <StatusBadge status={places[0].displayStatus} />}
    {more}{open}
  </CardContent></Card>;
  return <>{lines.map(({place, assignment, index, span}, i) => {
    const values = {
      enterprise: place.name, department: assignment?.department?.name, position: assignment?.position?.name,
      phone: contacts(place, "phone"), email: contacts(place, "email"),
      status: place.displayStatus && <>
        {hidden.includes("enterprise") && places.length > 1 && !common && <div className="text-xs text-muted-foreground">{place.name}</div>}
        <StatusBadge status={place.displayStatus} />
      </>,
    };
    return <TableRow key={place.enterpriseId + index} style={{borderBottom:0}}>
      {!i && <TableCell rowSpan={lines.length} className="border-b">{person}{more}</TableCell>}
      {columns.map(({id}) => {
        const pair = id === "department" || id === "position";
        const shared = id === "status" && common;
        if (shared && i || !pair && index) return null;
        const size = shared ? lines.length : pair ? 1 : span;
        return <TableCell key={id} rowSpan={size} className="whitespace-normal wrap-anywhere"
          style={{borderBottom: i + size === lines.length ? "1px solid var(--border)" :
            index + size === span ? "1px dashed var(--border)" : undefined}}>
          {Array.isArray(values[id]) && values[id].length === 0 || !values[id] ? "—" : values[id]}
        </TableCell>;
      })}
      {!i && <TableCell rowSpan={lines.length} className="border-b text-right">{open}</TableCell>}
    </TableRow>;
  })}</>;
}
