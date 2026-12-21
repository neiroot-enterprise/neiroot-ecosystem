import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Combobox as Parts } from "@base-ui/react/combobox";
import { ChevronDown, Funnel, RotateCcw, Search, X } from "lucide-react";
import { api } from "@/shared/api/client";
import { selectTriggerClassName } from "@/shared/ui/select";
import { cn } from "@/shared/lib/utils";
import { Button } from "@/shared/ui/button";
import { Combobox, ComboboxContent, ComboboxEmpty, ComboboxItem, ComboboxList } from "@/shared/ui/combobox";
import { ErrorMessage } from "@/shared/ui/components";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/shared/ui/sheet";
import { WorkFilterSelect, statusItems, type Options } from "./employee-work-list";
import type { EmployeeDirectory } from "./employee-directory";

export type ListFilters = { enterprise: string; departmentId: string; positionId: string; status: string };
const defaults: ListFilters = { enterprise: "", departmentId: "", positionId: "", status: "working" };
const count = (value: ListFilters) => (Object.keys(defaults) as (keyof ListFilters)[])
  .filter(key => value[key] !== defaults[key]).length;

type Source = { path: string; subject?: string; directory?: EmployeeDirectory };
function optionsQuery({path, subject}: Source, {enterprise, status}: ListFilters) {
  const params = new URLSearchParams({status});
  if (enterprise) params.set("enterpriseId", enterprise);
  return {
    queryKey: ["employees", "options", subject, path, enterprise, status],
    queryFn: ({signal}: {signal: AbortSignal}) => api<Options>(path + "/filter-options?" + params, {signal}),
  };
}

export function useFilterOptions(source: Source, value: ListFilters, enabled: boolean) {
  return useQuery({...optionsQuery(source, value), enabled});
}

type Choice = { value: string; label: string };
function SearchFilter({label, items, value, change, mobile}: {
  label: string; items: Choice[]; value: string; change: (id: string) => void; mobile: boolean;
}) {
  const [text, setText] = useState("");
  const selected = items.find(item => item.value === value);
  return <Combobox<Choice> items={items} value={selected ?? null}
    itemToStringLabel={item => item.label} itemToStringValue={item => item.value}
    isItemEqualToValue={(a,b) => a.value === b.value}
    inputValue={text} onInputValueChange={setText} onOpenChange={() => setText("")}
    onValueChange={item => { if (item) change(item.value); }}>
    <Parts.Trigger aria-label={label} data-size="sm"
      className={cn(selectTriggerClassName, "min-w-0", mobile ? "w-full data-[size=sm]:h-11" : "max-w-52")}>
      <span className="truncate">{selected?.label ?? label}</span><ChevronDown className="size-4 shrink-0 text-muted-foreground" />
    </Parts.Trigger>
    <ComboboxContent style={{width:"max(18rem, var(--anchor-width))"}}>
      <div className="flex items-center gap-2 border-b px-3">
        <Search className="size-4 text-muted-foreground" />
        <Parts.Input aria-label={"Поиск: " + label} placeholder="Поиск" className="h-10 min-w-0 flex-1 bg-transparent text-base outline-none md:text-sm" />
        {text && <Button variant="ghost" size="icon-sm" aria-label="Очистить поиск в списке"
          onMouseDown={event => event.preventDefault()} onClick={() => setText("")}><X /></Button>}
      </div>
      <ComboboxEmpty>Ничего не найдено</ComboboxEmpty>
      <ComboboxList className="max-h-[min(18rem,calc(var(--available-height)-3rem))]">
        {(item: Choice) => <ComboboxItem key={item.value} value={item} className="py-2 wrap-anywhere">{item.label}</ComboboxItem>}
      </ComboboxList>
    </ComboboxContent>
  </Combobox>;
}

type Props = { source: Source; value: ListFilters; apply: (next: ListFilters) => void };
function Fields({source, value, apply, mobile = false}: Props & {mobile?: boolean}) {
  const {directory} = source;
  const [draft, setDraft] = useState(value);
  const current = mobile ? draft : value;
  const update = mobile ? setDraft : apply;
  const options = useFilterOptions(source, current, true);
  const client = useQueryClient();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<unknown>();
  async function changeEnterprise(enterprise: string) {
    if (enterprise === current.enterprise) return;
    const next = {...defaults, enterprise, status: current.status};
    setError(undefined);
    if (next.status === "working") return update(next);
    setPending(true);
    try {
      const allowed = await client.fetchQuery(optionsQuery(source, next));
      if (!allowed.statuses.some(s => s === next.status)) next.status = "working";
      update(next);
    } catch (reason) { setError(reason); }
    finally { setPending(false); }
  }
  const fields = [
    ...(directory ? [{label:"Предприятие", value:current.enterprise, change:changeEnterprise,
      items:[{value:"", label:"Все предприятия"}, ...directory.enterprises.map(e => ({value:e.id,label:e.name}))]}] : []),
    ...(["departments","positions"] as const).map(key => {
      const dept = key === "departments";
      const field = dept ? "departmentId" : "positionId";
      return { label:dept ? "Отдел" : "Должность", value:current[field],
        change:(id: string) => update({...current, [field]:id}),
        items:[{value:"",label:dept ? "Все отделы" : "Все должности"}, ...(options.data?.[key] ?? []).map(o => {
          const company = directory?.enterprises.find(e => e.id === o.enterpriseId);
          return {value:o.id,label: company && !current.enterprise ? o.name + " · " + company.name : o.name};
        })]};
    }),
  ];
  return <fieldset disabled={pending} className={mobile ? "grid min-w-0 gap-4" : "hidden min-w-0 flex-wrap items-center gap-2 md:flex"}>
    {fields.map(field => <div key={field.label} className="grid min-w-0 gap-1.5">
      {mobile && <span className="font-medium">{field.label}</span>}
      <SearchFilter {...field} mobile={mobile} />
    </div>)}
    <div className="grid min-w-0 gap-1.5">
      {mobile && <span className="font-medium">Статус</span>}
      <WorkFilterSelect label="Статус" mobile={mobile} value={current.status} items={statusItems(options.data)}
        change={status => update({...current,status})} />
    </div>
    {count(current) > 0 && <Button variant="ghost" size="sm" className="text-primary" onClick={() => {
      setError(undefined); update(defaults);
    }}><RotateCcw /> Сбросить фильтры</Button>}
    {!!(error || options.error) && <ErrorMessage error={error || options.error} />}
    {mobile && <Button className="h-11" onClick={() => apply(current)}>Применить</Button>}
  </fieldset>;
}

export function EmployeeListFilters(props: Props) {
  const [open, setOpen] = useState(false);
  const active = count(props.value);
  return <>
    <Fields {...props} />
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger render={<Button className="md:hidden" variant="outline" size="sm" />}>
        <Funnel /> Фильтры{active ? " (" + active + ")" : ""}
      </SheetTrigger>
      <SheetContent side="bottom" className="max-h-[90dvh] overflow-y-auto rounded-t-2xl p-5">
        <SheetTitle>Фильтры</SheetTitle>
        {open && <Fields {...props} mobile apply={next => {props.apply(next); setOpen(false);}} />}
      </SheetContent>
    </Sheet>
  </>;
}
