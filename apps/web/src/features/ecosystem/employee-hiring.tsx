import { AssignmentSummary } from "./assignment-summary";
import { WorkAssignmentEditor, type HiringRow } from "./work-assignment-editor";
import { useState } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { Plus, X } from "lucide-react";
import { api } from "@/shared/api/client";
import type { components } from "@/shared/api/schema.gen";
import { Card } from "@/shared/ui/card";
import { Busy, ErrorMessage } from "@/shared/ui/components";
import { SelectField } from "@/shared/ui/select";
import { employeeAPI, type EmployeeScope } from "./employee-scope";
import { RoleBadge } from "./employee-role-badge";
import { EmployeeCardButton, assignmentPencilClassName } from "./employee-card-ui";

type Schema = components["schemas"];
type Enterprise = Schema["PersonalEnterprise"];
type Access = Schema["EnterpriseEmployeeAccess"];
type Role = Schema["AssignableRole"];
type Row = HiringRow;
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

export function useHiring(tenant: EmployeeScope, chooseEnterprise: boolean, invite: boolean) {
  const v2 = tenant.version === "v2";
  const personal = useQuery({
    queryKey: ["personal-ecosystem", tenant.subject],
    queryFn: ({ signal }) => api<Schema["PersonalEcosystem"]>("/api/v2/me/ecosystem", { signal }),
    enabled: v2,
  });
  const all = new Map<string, Enterprise>();
  if (v2) for (const item of [tenant, ...(personal.data?.enterprises ?? [])]) all.set(item.id, item);
  const access = useHiringAccess(tenant.subject, [...all.values()]);
  const initial = [chooseEnterprise ? "" : tenant.id];
  const [ids, setIds] = useState(initial);
  const [single, setSingle] = useState(initial[0]);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [panelDirty, setPanelDirty] = useState(false);
  const visible = invite ? [single] : ids;
  const target = { ...tenant, id: visible[0] || tenant.id };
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
  const dirty = Object.keys(drafts).length > 0 || single !== initial[0] || ids.join() !== initial.join();
  const payload = v2 ? {
    role: jobs[0].role, placements: jobs[0].placements,
    additionalEmployments: jobs.length > 1 ? jobs.slice(1) : undefined,
  } : {};
  function switchMode(toInvite: boolean) {
    if (toInvite) setSingle(ids[0]);
    else setIds(prev => [single, ...prev.slice(1).filter(id => id !== single)]);
  }
  return { ...access, target, visible, invite, ids, setIds, setSingle, draft, update, setPanelDirty,
    dirty: dirty || panelDirty, valid, payload, switchMode, error: personal.error ?? access.error,
    disabled: !valid || panelDirty };
}

type Hiring = ReturnType<typeof useHiring>;
const removeStyle = "size-7 px-0 text-muted-foreground hover:text-destructive hover:bg-destructive/10 dark:hover:bg-destructive/10";

export function HiringBlocks({hiring, name}: {hiring:Hiring; name:string}) {
  const [adding, setAdding] = useState(false);
  const items = [...hiring.available].map(([value,a]) => ({value,label:a.name}));
  const unused = items.filter(item => !hiring.ids.includes(item.value));
  return <Card className="gap-1.5 px-4 pt-3 pb-4">
    <div className="-mt-1 -mr-2 flex items-center justify-between">
      <h2 className="text-base font-semibold">Места работы</h2>
      {!hiring.invite && hiring.ids[0] && unused.length>0 && <EmployeeCardButton
        type="button" variant="ghost" className={assignmentPencilClassName + " px-0"}
        title={adding ? "Отменить добавление" : "Добавить предприятие"} tooltipSide="bottom"
        aria-label={adding ? "Отменить добавление" : "Добавить предприятие"} aria-expanded={adding}
        onClick={() => setAdding(!adding)}>{adding ? <X/> : <Plus/>}</EmployeeCardButton>}
    </div>
    {hiring.invite && <p className="text-muted-foreground">По ссылке сотрудник подключится к одному предприятию.</p>}
    {adding && !hiring.invite && <div className="flex flex-wrap gap-2">
      {unused.map(item => <EmployeeCardButton key={item.value} type="button" variant="outline"
        onClick={() => { hiring.setIds([...hiring.ids,item.value]); setAdding(false); }}><Plus/>{item.label}</EmployeeCardButton>)}
    </div>}
    <ErrorMessage error={hiring.error}/>
    {hiring.visible.map(id => {
      if (!id) return <div key="choose" className="grid gap-x-4 sm:grid-cols-2">
        <SelectField label="Предприятие" value=""
          items={[{value:"", label:"Выберите предприятие"}, ...items]}
          onValueChange={v => { if (v) hiring.invite ? hiring.setSingle(v) : hiring.setIds([v]); }}/>
      </div>;
      const access = hiring.available.get(id);
      const rows = hiring.draft(id).rows;
      const remove = () => {
        hiring.setIds(hiring.ids.filter(v=>v!==id));
        hiring.update(id,empty);
      };
      const multiple = hiring.visible.length>1;
      const choices = items.filter(item => item.value === id || !hiring.visible.includes(item.value));
      return <div key={id} className="grid min-w-0 gap-1.5 [&+div]:mt-1.5 [&+div]:border-t [&+div]:pt-3">
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-x-3 gap-y-2 sm:grid-cols-2 sm:gap-x-4">
          <SelectField className="col-start-1 row-start-1" label="Предприятие" value={id} items={choices}
            onValueChange={v => {
              if (hiring.invite) hiring.setSingle(v);
              else hiring.setIds(hiring.ids.map(current => current === id ? v : current));
            }}/>
          <div className="contents sm:flex sm:items-center sm:gap-2">
            {access && <div className="col-span-2 row-start-2 flex items-center gap-2 sm:h-8">
              <span className="text-muted-foreground">Роль:</span>
              <RoleBadge role={hiring.draft(id).role} large />
            </div>}
            <div className="col-start-2 row-start-1 flex h-8 items-center gap-1 sm:ml-auto">
              {access && (access.canAssign || access.role === "owner") && <WorkAssignmentEditor
                tenant={{ ...hiring.target, id, name: access.name, role: access.role, archived: access.archived }}
                name={name}
                canEditRole={access.role === "owner"}
                onDirty={hiring.setPanelDirty}
                place={{
                  enterpriseId: id, name: access.name, role: hiring.draft(id).role, rows,
                  requiresDepartment: !!access.requiresDepartment,
                  apply: (role, rows) => hiring.update(id, { role, rows }),
                }}
              />}
            {multiple && <EmployeeCardButton type="button" variant="ghost" title="Убрать предприятие" aria-label={`Убрать «${access?.name ?? "предприятие"}»`}
              className={removeStyle} onClick={remove}><X/></EmployeeCardButton>}
            </div>
          </div>
        </div>
        {!access ? hiring.loading ? <Busy/> : <p role="alert">Нет права принимать сотрудников в выбранное предприятие.</p> : <>
          <div className="flex items-center gap-1.5">
            <h4 className="font-medium">Отделы и должности</h4>
          </div>
          {rows.length ? <div className="min-w-0 divide-y">
            {rows.map((row, i) => (
              <div key={i} className="py-2 first:pt-0 last:pb-0">
                <AssignmentSummary departmentName={row.departmentName} positionName={row.positionName} />
              </div>
            ))}
          </div> :
            <p className="text-muted-foreground">Без отдела и должности</p>}
        </>}
      </div>;
    })}
    {hiring.visible[0] && !hiring.valid && !hiring.loading && <p role="alert" className="text-destructive">Проверьте доступ к выбранным предприятиям, ролям и назначениям.</p>}
  </Card>;
}
