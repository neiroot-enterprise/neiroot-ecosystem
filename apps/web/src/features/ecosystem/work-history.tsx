import { useId, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, History } from "lucide-react";
import { api } from "@/shared/api/client";
import type { components } from "@/shared/api/schema.gen";
import { Card, CardTitle } from "@/shared/ui/card";
import { Busy, ErrorMessage } from "@/shared/ui/components";
import { ListPagination } from "@/shared/ui/list-pagination";
import { ScrollArea } from "@/shared/ui/scroll-area";
import { Select, SelectTrigger, SelectContent, SelectItem, SelectValue } from "@/shared/ui/select";
import { Sheet, SheetTitle, SheetDescription, SheetContent, SheetHeader } from "@/shared/ui/sheet";
import { EmployeeCardButton as Button, assignmentPencilClassName, employeeSheetContentClassName } from "./employee-card-ui";
import { employeeAPI } from "./employee-scope";
import type { Workplace } from "./workplace-role";

type Schema = components["schemas"];
type Entry = Schema["WorkHistory"];
const formatter = new Intl.DateTimeFormat("ru", { day: "numeric", month: "long", year: "numeric" });

function date(value: string) {
  return formatter.format(new Date(value));
}

function interval(dates: Schema["WorkDates"] | undefined, ongoing: boolean) {
  const start = dates?.startedAt ? date(dates.startedAt) : "Дата начала неизвестна";
  const end = dates?.endedAt ? date(dates.endedAt) : ongoing ? "по настоящее время" : "Дата окончания неизвестна";
  return start + " — " + end;
}

function names(job: Schema["WorkAssignment"], part?: Schema["WorkNameInterval"]) {
  return [
    job.position && (part?.positionName || "Название должности неизвестно"),
    job.department && (part?.departmentName || "Название отдела неизвестно"),
  ].filter(Boolean).join(" · ") || "Без отдела и должности";
}

function Timeline({ entry }: { entry: Entry }) {
  const points = entry.assignments.map(job => {
    const parts = entry.names.filter(part => part.assignmentId === job.id);
    const ongoing = job.state !== "ended";
    return {
      id: job.id, active: job.state === "active", time: job.dates?.startedAt,
      label: names(job, parts.at(-1)), dates: interval(job.dates, ongoing),
      detail: <>
        {job.state === "suspended" && <p>Назначение приостановлено</p>}
        {parts.length > 1 && <div className="mt-2 space-y-1 rounded-lg bg-muted p-2">
          <p className="font-medium text-foreground">Изменения названий</p>
          {parts.map((part, i) => <p key={i}>
            <span className="block text-foreground">{names(job, part)}</span>
            {interval(part, ongoing && i === parts.length - 1)}
          </p>)}
        </div>}
      </>,
    };
  });
  for (const event of entry.events ?? []) {
    if (event.kind !== "transfer" && event.kind !== "dismissal") continue;
    points.push({
      id: event.operationId ?? event.kind, active: false, time: event.occurredAt,
      label: event.kind === "transfer" ? "Перевод в другое предприятие" : "Увольнение",
      dates: event.occurredAt ? date(event.occurredAt) : "Дата неизвестна",
      detail: <>
        {event.initiator && <p>Инициатор — {event.initiator}</p>}
        {event.completedBy && event.completedBy !== event.initiator && <p>Исполнитель — {event.completedBy}</p>}
      </>,
    });
  }
  points.sort((a, b) => (b.time ? Date.parse(b.time) : 0) - (a.time ? Date.parse(a.time) : 0));
  return <>
    {!entry.assignments.length && <p className="pb-3 text-muted-foreground">Без назначений</p>}
    {points.map((point, i) => <div key={point.id} className="relative pb-4 pl-6">
      {i < points.length - 1 && <span className="absolute left-[6px] top-[10px] h-full w-[2px] bg-primary/25" />}
      <span className={"absolute top-[5px] left-[2px] size-[10px] rounded-full border-2 " +
        (point.active ? "bg-primary border-primary" : "border-muted-foreground bg-card")} />
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <span className="font-medium">{point.label}</span>
        <span className="text-[13px] text-muted-foreground">{point.dates}</span>
      </div>
      <div className="text-[13px] text-muted-foreground">{point.detail}</div>
    </div>)}
  </>;
}

function Period({ entry, enterprise }: { entry: Entry; enterprise?: Schema["WorkOption"] }) {
  const [expanded, toggle] = useState(false);
  const id = useId();
  const open = entry.period.state === "open";
  const jobs = [...new Set(entry.names.map(part => part.positionName).filter(Boolean))];
  const dates = entry.period.dates ? interval(entry.period.dates, open) : "Назначения в доступных отделах";
  return <div className="border-t wrap-anywhere">
    <button type="button" className="group -mx-2 flex w-[calc(100%+1rem)] items-center gap-2 rounded-lg px-2 py-2.5 text-left outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      aria-expanded={expanded} aria-controls={id} onClick={() => toggle(!expanded)}>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5 sm:flex-row sm:items-center sm:gap-4">
        <span className="min-w-0 sm:flex-1">
          <span className="flex flex-wrap items-center gap-1.5">
            <span className="font-medium">{enterprise ? enterprise.name : dates}</span>
            {open && <span className="rounded-md bg-accent px-1.5 py-0.5 text-xs text-primary">{enterprise ? "Работаю" : "Работает"}</span>}
            {enterprise?.archived && <span className="text-xs text-muted-foreground">В архиве</span>}
          </span>
          {enterprise && jobs.length > 0 && <span className="mt-0.5 block text-[13px] text-muted-foreground">{jobs.join(" · ")}</span>}
        </span>
        {enterprise && <span className="text-[13px] text-muted-foreground sm:text-right sm:text-sm sm:text-foreground">{dates}</span>}
      </span>
      <ChevronDown size={16} className={"shrink-0 text-muted-foreground group-hover:text-primary " + (expanded ? "rotate-180" : "")} />
    </button>
    <div id={id} hidden={!expanded} className="px-2 pt-2">{expanded && <Timeline entry={entry} />}</div>
  </div>;
}

export function WorkHistory({ subject, place }: { subject?: string; place?: Workplace }) {
  const [filter, setFilter] = useState("all");
  const [page, go] = useState(0);
  const [size, resize] = useState(10);
  const scroller = useRef<HTMLDivElement>(null);
  const path = place ? employeeAPI({ version: "v2", id: place.enterpriseId }) + "/" + place.employeeId + "/history"
    : "/api/v2/me/employment-history";
  const params = new URLSearchParams({ limit: String(size), offset: String(page * size) });
  if (filter !== "all") params.set("enterpriseId", filter);
  const query = useQuery({
    queryKey: ["work-history", subject, path, params.toString()],
    queryFn: ({ signal }) => api<Schema["WorkHistoryPage"]>(path + "?" + params, { signal }),
    gcTime: 0, retry: false,
  });
  const [options, setOptions] = useState<Schema["WorkOption"][]>([]);
  const companies = query.data?.enterprises ?? [];
  const choices = filter === "all" ? companies : options;
  const items = [{ label: "Все предприятия", value: "all" }, ...choices.map(c => ({ label: c.name, value: c.id }))];
  const total = query.data?.total ?? 0;
  function changePage(next: number) {
    go(next);
    if (scroller.current) scroller.current.scrollTop = 0;
  }
  const rows = <div key={params.toString()} className="px-4 pb-1 text-sm">
    {query.isError ? <div className="space-y-2 py-3">
      <ErrorMessage error={query.error} />
      <Button variant="outline" onClick={() => void query.refetch()}>Повторить</Button>
    </div> : query.isPending ? <Busy /> : total === 0 ?
      <p className="pb-3 text-muted-foreground">Записей о работе пока нет.</p> :
      query.data.items.map(entry => <Period key={entry.period.id} entry={entry}
        enterprise={companies.find(c => c.id === entry.enterpriseId)} />)}
  </div>;
  const pages = total > 10 && <ListPagination pageIndex={page} pageSize={size} pageCount={Math.ceil(total / size)}
    pageSizeLabel="Периодов на странице" keepFooterVisible={!place} onPageChange={changePage}
    onPageSizeChange={n => { resize(n); changePage(0); }} />;
  if (place) return <>
    <ScrollArea viewportProps={{ ref: scroller }} className="min-h-0 flex-1">{rows}</ScrollArea>{pages}
  </>;
  return <Card className="gap-0 p-0">
    <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
      <CardTitle><h2>Периодов работы{query.data && " · " + total}</h2></CardTitle>
      {choices.length > 1 && <Select items={items} value={filter} onValueChange={v => {
        if (v) { setOptions(choices); setFilter(v); changePage(0); }
      }}>
        <SelectTrigger aria-label="Предприятие" size="sm" className="min-w-[178px] max-w-full"><SelectValue className="min-w-0 truncate block!" /></SelectTrigger>
        <SelectContent fitContent>{items.map(i => <SelectItem key={i.value} value={i.value}>{i.label}</SelectItem>)}</SelectContent>
      </Select>}
    </div>
    {rows}{pages}
  </Card>;
}

export function HistoryButton({ place, name, subject }: { place: Workplace; name: string; subject?: string }) {
  const [open, setOpen] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  if (!place.allowedActions?.includes("viewHistory")) return null;
  return <>
    <Button variant="ghost" title="История работы" tooltipSide="bottom" className={assignmentPencilClassName + " px-0"}
      aria-label={"История работы в «" + place.name + "»"} onClick={() => setOpen(true)}><History aria-hidden /></Button>
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetContent initialFocus={title} className={employeeSheetContentClassName + " gap-0 overflow-hidden text-sm"}>
        <SheetHeader className="shrink-0 gap-0">
          <SheetTitle ref={title} tabIndex={-1} className="text-center leading-6 outline-none">История работы</SheetTitle>
          <SheetDescription className="mt-3 wrap-anywhere">{name} · {place.name}</SheetDescription>
        </SheetHeader>
        {open && <WorkHistory subject={subject} place={place} />}
      </SheetContent>
    </Sheet>
  </>;
}
