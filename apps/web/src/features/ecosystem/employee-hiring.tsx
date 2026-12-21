import { useId, useRef, useState } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { Pencil, Plus, Save, X } from "lucide-react";
import { api } from "@/shared/api/client";
import type { components } from "@/shared/api/schema.gen";
import { Button } from "@/shared/ui/button";
import { Card } from "@/shared/ui/card";
import { Busy, ErrorMessage } from "@/shared/ui/components";
import { SelectField } from "@/shared/ui/select";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/shared/ui/sheet";
import { employeeAPI, type EmployeeScope } from "./employee-scope";
import { EmployeeRolePicker } from "./employee-role-picker";
import { RoleBadge } from "./employee-role-badge";
import { EmployeeTooltip } from "./employee-tooltip";
import { AssignmentFooter, assignmentPencilClassName, EmployeeCardButton, employeeSheetContentClassName } from "./employee-card-ui";

type Schema = components["schemas"];
type Enterprise = Schema["PersonalEnterprise"];
type Access = Schema["EnterpriseEmployeeAccess"];
type Role = Schema["AssignableRole"];
type Placement = Schema["WorkPlacement"];
type Row = Placement & { departmentName?: string; positionName?: string };
type Draft = { role: Role; rows: Row[] };
const empty: Draft = { role: "user", rows: [] };

export function useHiringAccess(subject: string | undefined, enterprises: Enterprise[]) {
  const results = useQueries({ queries: enterprises.map(({ id }) => ({
    queryKey: ["employee-access", subject, id],
    queryFn: ({ signal }: { signal: AbortSignal }) => api<Access>(employeeAPI({id, version:"v2"})+"/access", {signal}),
    retry: false,
  })) });
  const available = new Map<string, Access>();
  enterprises.forEach(({id}, i) => {
    const { data, error } = results[i];
    if (!error && data && !data.archived && (data.canHire || data.role === "owner")) available.set(id, data);
  });
  return { available, loading: results.some(result => result.isPending), error: results.find(result => result.error)?.error };
}

export function useHiring(tenant: EmployeeScope, selected: Enterprise[], invite: boolean) {
  const v2 = tenant.version === "v2";
  const personal = useQuery({
    queryKey: ["personal-ecosystem", tenant.subject],
    queryFn: ({ signal }) => api<Schema["PersonalEcosystem"]>("/api/v2/me/ecosystem", { signal }),
    enabled: v2,
  });
  const all = new Map<string, Enterprise>();
  if (v2) for (const item of [tenant, ...selected, ...(personal.data?.enterprises ?? [])]) all.set(item.id, item);
  const access = useHiringAccess(tenant.subject, [...all.values()]);
  const initial = selected.length ? selected.map(item => item.id) : [tenant.id];
  const [ids, setIds] = useState(initial);
  const [single, setSingle] = useState(tenant.id);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [editing, setEditing] = useState<string>();
  const [panel, setPanel] = useState<string>();
  const visible = invite ? [single] : ids;
  const target = { ...tenant, id: visible[0] };
  const draft = (id: string) => drafts[id] ?? empty;
  const update = (id:string, patch:Partial<Draft>) => setDrafts(prev => ({...prev, [id]:{...(prev[id] ?? empty), ...patch}}));
  const jobs = visible.map(enterpriseId => {
    const { role, rows } = draft(enterpriseId);
    return { enterpriseId, role, placements: rows.length ? rows.map(({ departmentId, positionId }) => ({ departmentId, positionId })) : undefined };
  });
  const valid = !v2 || jobs.every(item => {
    const rights = access.available.get(item.enterpriseId);
    return !!rights && (item.role === "user" || rights.role === "owner") && (!item.placements || rights.canAssign);
  });
  const dirty = Object.keys(drafts).length > 0 || single !== tenant.id || ids.join() !== initial.join();
  const payload = v2 ? {
    role: jobs[0].role, placements: jobs[0].placements,
    additionalEmployments: jobs.length > 1 ? jobs.slice(1) : undefined,
  } : {};
  function switchMode(toInvite: boolean) {
    setEditing(undefined);
    if (toInvite) setSingle(ids[0]);
    else setIds(prev => [single, ...prev.slice(1).filter(id => id !== single)]);
  }
  return { ...access, target, visible, invite, ids, setIds, setSingle, draft, update, editing, setEditing,
    panel, setPanel, dirty, valid, payload, switchMode, error: personal.error ?? access.error,
    disabled: !valid || !!panel || !!editing };
}

type Hiring = ReturnType<typeof useHiring>;
const removeStyle = "size-7 px-0 text-muted-foreground hover:text-destructive hover:bg-destructive/10 dark:hover:bg-destructive/10";

function DraftRole({ id, access, hiring }: { id: string; access: Access; hiring: Hiring }) {
  const fieldId = useId();
  const pencil = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const keyboard = useRef(false);
  const current = hiring.draft(id).role;
  const [role, setRole] = useState(current);
  const editing = hiring.editing === id;
  function close() {
    hiring.setEditing(undefined);
    if (keyboard.current) requestAnimationFrame(() => pencil.current?.focus());
  }
  return <div className="flex max-w-full items-center gap-1.5 max-[540px]:order-3 max-[540px]:basis-full"
    onBlur={event => {
      if (editing && current === role && !event.currentTarget.contains(event.relatedTarget)) hiring.setEditing(undefined);
    }}
    onPointerDownCapture={() => { keyboard.current = false; }}
    onKeyDownCapture={event => {
      if (event.key !== "Escape") keyboard.current = true;
      if (!editing || event.key !== "Escape" || event.nativeEvent.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      close();
    }}>
    {!editing ? <>
      <RoleBadge role={current} />
      {access.role === "owner" && <EmployeeTooltip label="Изменить роль" side="bottom">
        <Button type="button" ref={pencil} size="icon-sm" variant="ghost" className={assignmentPencilClassName}
          aria-label={`Изменить роль в «${access.name}»`} onClick={event => {
            keyboard.current = event.detail === 0;
            setRole(current);
            hiring.setEditing(id);
            requestAnimationFrame(() => input.current?.focus());
          }}><Pencil /></Button>
      </EmployeeTooltip>}
    </> : <>
      <div className="w-[156px] min-w-0 max-[540px]:w-[166px] [&_[data-slot=input-group]]:h-7 max-[540px]:[&_[data-slot=input-group]]:h-8 [&_input]:text-[13px]!">
        <EmployeeRolePicker id={fieldId} label={`Роль в «${access.name}»`} inputRef={input} value={role} onValueChange={setRole}/>
      </div>
      <Button type="button" size="icon-sm" aria-label="Применить роль" disabled={role === current}
        onClick={() => { hiring.update(id,{role}); close(); }}><Save /></Button>
      <Button type="button" size="icon-sm" variant="ghost" aria-label="Отменить изменение роли" onClick={close}><X /></Button>
    </>}
  </div>;
}

function Summary({row}: {row: Row}) {
  return <div className="grid min-w-0 gap-1 break-words py-2 sm:grid-cols-2 sm:gap-4">
    <div><span className="text-muted-foreground">Отдел: </span>{row.departmentName || "Без отдела"}</div>
    <div><span className="text-muted-foreground">Должность: </span>{row.positionName || "Без должности"}</div>
  </div>;
}

function InitialAssignments({ id, access, hiring }: {id:string;access:Access;hiring:Hiring}) {
  const [rows, setRows] = useState(hiring.draft(id).rows);
  const [index, edit] = useState(rows.length ? -1 : 0);
  const [value, setValue] = useState<Row>({});
  const [error, fail] = useState("");
  const options = useQuery({
    queryKey: ["hire-options", hiring.target.subject, id],
    queryFn: ({signal}) => api<Schema["WorkFilterOptions"]>(employeeAPI({id,version:"v2"})+"/filter-options", {signal}),
    staleTime: 0,
  });
  const close = () => hiring.setPanel(undefined);
  const begin = (i:number) => { setValue(rows[i] ?? {}); fail(""); edit(i); };
  const adding = index === rows.length;
  function apply() {
    if (!value.departmentId && !value.positionId) return fail("Выберите отдел или должность.");
    if (!value.departmentId && access.requiresDepartment) return fail("Выберите отдел в доступной ветви.");
    if (rows.some((r,i) => i !== index && r.departmentId === value.departmentId && r.positionId === value.positionId))
      return fail("Такое назначение уже есть.");
    const next = rows.slice();
    next[index] = value;
    setRows(next);
    edit(-1);
  }
  const editor = <div className="grid gap-3 rounded-lg bg-background p-3">
    <strong>{adding ? "Новое назначение" : "Изменить назначение"}</strong>
    {(["departments","positions"] as const).map(kind => {
      const department = kind === "departments";
      const items = (options.data?.[kind] ?? []).filter(item => !item.archived && item.enterpriseId === id);
      return <SelectField key={kind} label={department ? "Отдел" : "Должность"}
        value={(department ? value.departmentId : value.positionId) ?? ""}
        items={[{value:"",label:department ? access.requiresDepartment ? "Выберите отдел" : "Без отдела" : "Без должности"},
          ...items.map(item => ({value:item.id,label:item.name}))]}
        onValueChange={v => {
          fail("");
          const name = items.find(item => item.id === v)?.name;
          setValue(department ? {...value,departmentId:v || undefined,departmentName:name} : {...value,positionId:v || undefined,positionName:name});
        }}/>;
    })}
    {error && <p role="alert" className="text-destructive">{error}</p>}
    <div className="grid grid-cols-2 gap-2">
      <EmployeeCardButton type="button" variant="outline" onClick={() => edit(-1)}>Отмена</EmployeeCardButton>
      <EmployeeCardButton type="button" onClick={apply}>{adding ? "Добавить" : "Готово"}</EmployeeCardButton>
    </div>
  </div>;
  return <Sheet open onOpenChange={open => { if (!open) close(); }}>
    <SheetContent className={employeeSheetContentClassName} showCloseButton={false}>
      <SheetHeader>
        <SheetTitle className="text-center">Отделы и должности</SheetTitle>
        <div className="flex items-center justify-between">
          <SheetDescription className="text-base font-medium text-primary">{access.name}</SheetDescription>
          {index < 0 && <EmployeeCardButton type="button" variant="ghost" className={assignmentPencilClassName} title="Добавить назначение" aria-label="Добавить назначение" onClick={() => begin(rows.length)}><Plus/></EmployeeCardButton>}
        </div>
      </SheetHeader>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 text-sm">
        {options.isPending ? <Busy/> : options.error ? <ErrorMessage error={options.error}/> : <>
          {adding && editor}
          {rows.map((row,i) => <div key={i} className="border-b">
            <div className="flex items-center [&>div]:grid-cols-1 [&>div]:gap-1 [&>div]:flex-1">
              <Summary row={row}/>
              {index < 0 && <>
                <EmployeeCardButton type="button" variant="ghost" title="Изменить назначение" aria-label="Изменить назначение" className={assignmentPencilClassName} onClick={() => begin(i)}><Pencil/></EmployeeCardButton>
                <EmployeeCardButton type="button" variant="ghost" title="Убрать из черновика" aria-label="Убрать из черновика" className={removeStyle} onClick={() => setRows(rows.filter((_,j)=>j!==i))}><X/></EmployeeCardButton>
              </>}
            </div>
            {index === i && editor}
          </div>)}
        </>}
      </div>
      <AssignmentFooter>
        <EmployeeCardButton type="button" variant="outline" onClick={close}>Отмена</EmployeeCardButton>
        <EmployeeCardButton type="button" disabled={index>=0 || !options.data} onClick={() => { hiring.update(id,{rows}); close(); }}>Готово</EmployeeCardButton>
      </AssignmentFooter>
    </SheetContent>
  </Sheet>;
}

export function HiringBlocks({hiring}: {hiring:Hiring}) {
  const [adding, setAdding] = useState(false);
  const items = [...hiring.available].map(([value,a]) => ({value,label:a.name}));
  const unused = items.filter(item => !hiring.ids.includes(item.value));
  return <div className="grid gap-3 text-sm">
    <div className="flex items-center justify-between">
      <h2 className="text-base font-semibold">{hiring.invite ? "Предприятие" : "Предприятия"}</h2>
      {!hiring.invite && unused.length>0 && <EmployeeCardButton type="button" className="text-primary" variant="ghost"
        onClick={() => setAdding(!adding)}>{adding ? "Отмена" : <><Plus/>Добавить</>}</EmployeeCardButton>}
    </div>
    {hiring.invite && <p className="text-muted-foreground">По ссылке сотрудник подключится к одному предприятию.</p>}
    {adding && !hiring.invite && <div className="flex flex-wrap gap-2">
      {unused.map(item => <EmployeeCardButton key={item.value} type="button" variant="outline"
        onClick={() => { hiring.setIds([...hiring.ids,item.value]); setAdding(false); }}><Plus/>{item.label}</EmployeeCardButton>)}
    </div>}
    <ErrorMessage error={hiring.error}/>
    {hiring.visible.map(id => {
      const access = hiring.available.get(id);
      const rows = hiring.draft(id).rows;
      const remove = () => {
        hiring.setIds(hiring.ids.filter(v=>v!==id));
        hiring.update(id,empty);
        if(hiring.editing===id) hiring.setEditing(undefined);
      };
      const multiple = hiring.visible.length>1;
      return <Card key={id} className="gap-3 p-4">
        <div className="flex flex-wrap items-center gap-3">
          {!multiple && items.length>1 ? <SelectField className="w-full sm:w-1/2" label="Предприятие" value={id} items={items}
            onValueChange={v=>{hiring.setEditing(undefined); if(hiring.invite) hiring.setSingle(v); else hiring.setIds([v]);}}/>
            : <h3 className="min-w-0 break-words text-base font-medium text-primary">{access?.name}</h3>}
          {access && <DraftRole id={id} access={access} hiring={hiring}/>}
          {multiple && <EmployeeCardButton type="button" variant="ghost" title="Убрать предприятие" aria-label={`Убрать «${access?.name ?? "предприятие"}»`}
            className={removeStyle+" ml-auto"} onClick={remove}><X/></EmployeeCardButton>}
        </div>
        {!access ? hiring.loading ? <Busy/> : <p role="alert">Нет права принимать сотрудников в выбранное предприятие.</p> : <>
          <div className="flex items-center gap-1.5 border-t pt-2">
            <h4 className="font-medium">Отделы и должности</h4>
            {access.canAssign && <EmployeeCardButton type="button" variant="ghost" className={assignmentPencilClassName}
              title={rows.length ? "Изменить отделы и должности" : "Добавить назначение"} aria-label={rows.length ? "Изменить отделы и должности" : "Добавить назначение"}
              onClick={()=>hiring.setPanel(id)}>{rows.length ? <Pencil/> : <Plus/>}</EmployeeCardButton>}
          </div>
          {rows.length ? <div className="divide-y">{rows.map((row,i)=><Summary key={i} row={row}/>)}</div> :
            <p className="text-muted-foreground">Без отдела и должности</p>}
          {hiring.panel===id && <InitialAssignments id={id} access={access} hiring={hiring}/>}
        </>}
      </Card>;
    })}
    {!hiring.valid && !hiring.loading && <p role="alert" className="text-destructive">Проверьте доступ к выбранным предприятиям, ролям и назначениям.</p>}
  </div>;
}
