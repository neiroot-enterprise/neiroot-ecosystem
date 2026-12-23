import { EmployeeWorkAccess, accessAction } from "./employee-work-access";
import { EmployeeRehire } from "./employee-rehire";
import { EmployeeDismissal, type EmploymentNotice } from "./employee-dismissal";
import { UserMinus, UserPlus } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRightLeft, ChevronDown, CircleCheck, Clock3, Info, Plus, TriangleAlert } from "lucide-react";
import { api, APIError } from "@/shared/api/client";
import type { components } from "@/shared/api/schema.gen";
import { Alert, AlertTitle } from "@/shared/ui/alert";
import { SelectField } from "@/shared/ui/select";
import { Busy, ErrorMessage } from "@/shared/ui/components";
import { CardAction } from "@/shared/ui/card";
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuItem, DropdownMenuContent } from "@/shared/ui/dropdown-menu";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/shared/ui/sheet";
import { EmployeeNoticeAction, AssignmentFooter, employeeSheetContentClassName, EmployeeCardButton as Button } from "./employee-card-ui";
import { type EmployeeScope } from "./employee-scope";
import { refreshEmployeeAssignmentViews, workspaceAssignmentKey } from "./employee-assignment-queries";
import { WorkAssignmentEditor } from "./work-assignment-editor";
import { EmployeeConfirmationSheet } from "./employee-confirmation-sheet";
import type { Workplace } from "./workplace-role";

type Schema = components["schemas"];
type Command = Schema["WorkTransfer"];
type Operation = Schema["WorkOperation"];
type Target = Schema["WorkTransferTarget"];
type Attempt = { url: string; keyName: string; key: string; body: string };
type Context = { source: Workplace; operation: Operation };
type Props = { dismissible: Workplace[]; rehirePlaces: Workplace[]; onResult: (result: EmploymentNotice) => void; tenant: EmployeeScope; places: Workplace[]; name: string; onDirty: (dirty: boolean) => void };
const root = (id: string) => "/api/v2/enterprises/" + id;
const employee = (p: Workplace) => root(p.enterpriseId) + "/employees/" + p.employeeId;
const operations = (p: Workplace) => root(p.enterpriseId) + "/employee-operations";
function destinationFor({source, operation}: Context, places: Workplace[]) {
  return places.find(p => operation.places?.some(item =>
    item.enterpriseId !== source.enterpriseId && item.enterpriseId === p.enterpriseId &&
    item.employeeId === p.employeeId && item.periodId === p.period?.id));
}

const canContinue = (op: Operation) => op.state === "target_assigned" && op.allowedActions.includes("continue");

async function pendingFor(source: Workplace, signal: AbortSignal) {
  let offset = 0;
  while (true) {
    const page = await api<Schema["WorkOperationPage"]>(operations(source) + "?limit=100&offset=" + offset, { signal });
    const operation = page.items.find(op => op.kind === "transfer" && op.places?.some(p =>
      p.enterpriseId === source.enterpriseId && p.employeeId === source.employeeId && p.periodId === source.period?.id));
    if (operation) return operation;
    offset += page.items.length;
    if (!page.items.length || offset >= page.total) return null;
  }
}

function Note({ warning, children }: { warning?: boolean; children: ReactNode }) {
  const Icon = warning ? TriangleAlert : Info;
  return <div role="note" className={"flex gap-2 rounded-lg p-3 text-[13px] leading-[18px] wrap-anywhere " +
    (warning ? "border border-amber-400/40 bg-amber-500/10 text-amber-900 dark:text-amber-200" : "bg-primary/10 text-primary")}>
    <Icon className="mt-0.5 size-4 shrink-0"/><div>{children}</div>
  </div>;
}

export function EmployeeAssignmentOperation({ tenant, places, name, onDirty, dismissible, rehirePlaces, onResult }: Props) {
  const client = useQueryClient();
  const noticeTrigger = useRef<HTMLButtonElement | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const [kind, setKind] = useState<Command["kind"]>();
  const [resume, setResume] = useState<Context>();
  const [origin, setOrigin] = useState<Workplace>();
  const [choice, setChoice] = useState<Target>();
  const [confirm, setConfirm] = useState(false);
  const [uncertain, setUncertain] = useState<Attempt>();
  const [message, setMessage] = useState<{ text: string; success: boolean }>();
  const active = places.filter(p => p.period?.state === "open" && p.connected !== false);
  const reads = useQueries({ queries: active.map(p => ({
    queryKey: [...workspaceAssignmentKey, tenant.subject, p.enterpriseId, p.employeeId, "operations", p.period?.id],
    queryFn: ({signal}: {signal: AbortSignal}) => pendingFor(p, signal),
    staleTime: 0,
    retry: false,
  })) });
  const pending = active.flatMap((source, i) => {
    const operation = reads[i].data;
    return operation && !reads[i].error ? [{source, operation}] : [];
  });
  const sources = active.filter(p => !p.workAccessSuspended);
  const targets = useQueries({ queries: sources.map(p => ({
    queryKey: [...workspaceAssignmentKey, tenant.subject, p.enterpriseId, p.employeeId, "targets", p.period?.id],
    queryFn: ({signal}: {signal: AbortSignal}) => api<Target[]>(employee(p) + "/assignment-targets?kind=add", {signal}),
    staleTime: 0,
    retry: false,
  })) });
  const options = sources.flatMap((source, i) => targets[i].error ? [] :
    (targets[i].data ?? []).map(target => ({source, target})));
  const move = kind === "transfer";
  const movable = options.filter(o => o.target.canTransfer && !pending.length);
  const from = sources.filter(p => movable.some(o => o.source === p));
  const available = move ? movable.filter(o => o.source.enterpriseId === origin?.enterpriseId) : options;
  const destinations = new Map<string, typeof options[number]>();
  for (const o of available) {
    if (!destinations.has(o.target.enterpriseId) || o.source.enterpriseId === tenant.id)
      destinations.set(o.target.enterpriseId, o);
  }
  const access = useQuery({
    queryKey: ["employee-access", tenant.subject, choice?.enterpriseId],
    enabled: !!choice,
    queryFn: ({signal}) => api<Schema["EnterpriseEmployeeAccess"]>(root(choice!.enterpriseId) + "/employees/access", {signal}),
    staleTime: 0,
  });
  const selected = choice && destinations.get(choice.enterpriseId);
  const stale = choice && (!selected || selected.source.period?.id !== origin?.period?.id ||
    selected.target.targetPeriodId !== choice.targetPeriodId || selected.target.previouslyEmployed !== choice.previouslyEmployed);
  const refresh = () => refreshEmployeeAssignmentViews(client, ...new Set([
    ...places.map(p => p.enterpriseId),
    ...(choice ? [choice.enterpriseId] : []),
  ]));
  function close() {
    setKind(undefined);
    setResume(undefined);
    setChoice(undefined);
    setOrigin(undefined);
    setConfirm(false);
    onDirty(false);
  }
  async function send(attempt: Attempt) {
    const {url, keyName, key, body} = attempt;
    try {
      const result = await api<Operation>(url, {
        method: "POST", headers: { "Idempotency-Key": key }, body,
      });
      setUncertain(undefined);
      if (result.state === "completed" || result.state === "stopped") sessionStorage.removeItem(keyName);
      return result;
    } catch (error) {
      if (error instanceof APIError && error.status < 500 && error.status !== 408) {
        sessionStorage.removeItem(keyName);
        setUncertain(undefined);
      } else {
        // A lost response can follow a commit. Replay only this exact request.
        setUncertain(attempt);
      }
      throw error;
    }
  }
  const save = useMutation({
    mutationFn: async (placements: Command["placements"]) => {
      if (uncertain) return send(uncertain);
      const source = resume?.source ?? origin!;
      const op = resume?.operation;
      const path = op ? operations(source) + "/" + op.operationId : employee(source) + "/assignment-operations";
      if (op && !canContinue(op)) return api<Operation>(path);
      const body = op ? { version: op.version } : {
        kind: kind!, periodId: source.period!.id, targetEnterpriseId: choice!.enterpriseId,
        targetPeriodId: choice!.targetPeriodId, placements: placements?.length ? placements : undefined,
      } satisfies Command;
      const keyName = JSON.stringify(["work", tenant.subject, path, body]);
      const key = sessionStorage.getItem(keyName) ?? crypto.randomUUID();
      sessionStorage.setItem(keyName, key);
      return send({url: op ? path + "/continue" : path, keyName, key, body: JSON.stringify(body)});
    },
    onSuccess: async operation => {
      if (operation.state === "completed" || operation.state === "stopped" || operation.state === "cancelled") {
        setMessage({
          success: operation.state === "completed",
          text: operation.state !== "completed" ? "Операция остановлена." :
            operation.kind === "add" ? "Назначение добавлено." : "Перевод оформлен.",
        });
        close();
      } else {
        setResume({source: resume?.source ?? origin!, operation});
        setChoice(undefined);
        setKind(undefined);
        onDirty(false);
      }
      await refresh();
    },
    onError: async e => {
      if (e instanceof APIError && [403,404,409].includes(e.status)) {
        if (resume) {
          close();
          setMessage({ text: "Состояние операции или доступ изменились. Проверьте карточку.", success: false });
        }
        await refresh();
      }
    },
  });
  function start(action: Command["kind"]) {
    noticeTrigger.current = null;
    save.reset();
    setMessage(undefined);
    setKind(action);
    setOrigin(action === "transfer" ? from.find(p => p.enterpriseId === tenant.id) ?? from[0] : undefined);
  }
  function cancel() {
    if (save.isPending) return;
    if (uncertain) {
      setUncertain(undefined);
      close();
      void refresh();
    } else if (choice) setConfirm(true);
    else close();
  }
  const failed = [...reads, ...targets].find(q => q.error);
  const loading = reads.some(q => q.isPending);
  const continuing = resume && canContinue(resume.operation);
  const destination = resume && destinationFor(resume, places);
  const existing = places.find(p => p.enterpriseId === choice?.enterpriseId && p.period?.id === choice?.targetPeriodId);
  const other = active.filter(p => p.enterpriseId !== origin?.enterpriseId);
  const persistentNames = active.map(p => "«" + p.name + "»").join(" и ");
  const label = uncertain ? "Сверка операции" : resume ? continuing ? "Продолжить перевод" : resume.operation.kind === "add" ? "Сверка назначения" : "Сверка перевода"
    : move ? "Перевести" : "Назначить";
  const field = "items-center @min-[17rem]:grid-cols-[auto_minmax(0,1fr)] @min-[17rem]:gap-2 [&_label]:text-muted-foreground [&_label]:min-w-20";
  const footer = (rows: Command["placements"] = [], blocked = false) => (
    <AssignmentFooter>
      <Button variant="outline" disabled={save.isPending} onClick={cancel}>{resume || uncertain ? "Закрыть" : "Отмена"}</Button>
      <Button className="px-1 text-[13px]" disabled={save.isPending || (!resume && !uncertain && (!choice || !!stale || blocked ||
        !!access.error || !access.data || access.data.archived || (!!choice.targetPeriodId && !rows.length) || (move && !!pending.length) || loading || reads.some(q => q.isError)))}
        onClick={() => save.mutate(rows)}>
        {save.isPending ? "Подождите…" : uncertain ? "Проверить состояние" : resume ? continuing ? "Завершить перевод" : "Проверить состояние" : label}
      </Button>
    </AssignmentFooter>
  );
  const panel = (fields?: ReactNode, rows?: Command["placements"], blocked?: boolean) => <>
    <div inert={save.isPending} className="@container flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 pb-3">
      {uncertain ? <Note><strong>Ответ не получен</strong><br/>Проверьте результат той же операции. Повторно вводить данные не нужно.</Note> : resume ? continuing ? <>
        <div className="flex gap-2 border-b py-3"><CircleCheck className="mt-0.5 size-4 text-primary"/>
          <div>Приём оформлен<p className="mt-1 text-muted-foreground wrap-anywhere">{destination ? destination.name : "Новое место работы подтверждено."}
            {destination?.assignments?.length === 0 && " · Без отдела и должности"}</p></div>
        </div>
        <div className="flex gap-2"><Clock3 className="mt-0.5 size-4 text-primary"/>
          <div>Осталось завершить работу<p className="mt-1 text-muted-foreground wrap-anywhere">«{resume.source.name}»</p></div>
        </div>
        <Note>Повторно оформлять приём не требуется.</Note>
        <div className="mt-auto"><Note warning>Все назначения на предприятии «{resume.source.name}» завершатся. История работы сохранится.</Note></div>
      </> : <Note><strong>Результат пока неизвестен</strong><br/>Проверьте, какие изменения сохранены. Не начинайте новую операцию.</Note> : <>
        {move && <SelectField className={field} label="Откуда" value={origin?.enterpriseId ?? ""} disabled={save.isPending}
          items={from.map(p => ({value:p.enterpriseId,label:p.name}))}
          onValueChange={id => {setOrigin(from.find(p => p.enterpriseId === id)); setChoice(undefined); onDirty(false); save.reset();}}/>}
        <SelectField className={field} label={move ? "Куда" : "Предприятие"} value={choice?.enterpriseId ?? ""} disabled={save.isPending}
          items={[{value:"",label:"Выберите предприятие"}, ...[...destinations.values()].map(({target:t}) => ({value:t.enterpriseId,label:t.name}))]}
          onValueChange={id => {
            const item = destinations.get(id);
            if (item) setOrigin(item.source);
            setChoice(item?.target);
            onDirty(!!item);
            save.reset();
          }}/>
        {stale ? <p role="alert">Условия изменились. Выберите предприятие заново.</p> : choice && <>
          {choice.previouslyEmployed && <Note><strong>Сотрудник ранее работал в этом предприятии.</strong><br/>История предыдущей работы сохранится. Будет открыт новый период работы. Прежние должности и полномочия автоматически не восстанавливаются.</Note>}
          <p className="-mt-1 text-[13px] text-muted-foreground">{choice.targetPeriodId ?
            "Сотрудник уже работает в этом предприятии. Добавьте новое назначение. Роль и дата приёма сохранятся." :
            "Начальная роль — Пользователь. Отдел и должность можно указать позже."}</p>
          {access.isPending ? <Busy/> : access.error ? <ErrorMessage error={access.error}/> :
            <div className="border-t pt-2">{fields ?? <p className="text-muted-foreground">Нет права назначать отдел или должность.</p>}</div>}
          <div className="mt-auto">{move ? <Note warning><strong>Работа на предприятии «{origin?.name}» завершится</strong><br/>
            После приёма в «{choice.name}» все назначения в исходном предприятии завершатся. Роль и полномочия не перенесутся. {other.length === 1 ? "В «" + other[0].name + "» ничего не изменится." : other.length ? "Другие места работы сохранятся." : ""}</Note> :
            <Note>{active.length <= 2 ? "Работа на " + (active.length === 1 ? "предприятии " : "предприятиях ") + persistentNames + " сохранится." : "Действующие места работы сохранятся."} Повторное приглашение не потребуется.</Note>}</div>
        </>}
      </>}
      {!uncertain && save.error && <ErrorMessage error={save.error}/>}
    </div>
    {footer(rows, blocked)}
  </>;
  const accessPlaces = places.filter(place => place.workAccessVersion && place.period?.state === "open");
  const canControl = accessPlaces.some(accessAction);
  const [control, setControl] = useState(false);
  const [rehire, setRehire] = useState(false);
  const [dismiss, setDismiss] = useState(false);
  // A partial list can default to a different workplace and close the wrong period.
  const transferBlocked = targets.some(q => q.isPending || q.isFetching || q.isError);
  const canAssign = !!options.length && !loading && !reads.some(q => q.isError);
  const actor = access.data;
  return <>
    {(canAssign || canControl || rehirePlaces.length > 0 || dismissible.length > 0) && <CardAction className="row-span-1 flex h-0 items-center self-center">
      <DropdownMenu>
        <DropdownMenuTrigger ref={trigger} render={<Button className="h-6 gap-1 px-2 text-xs" variant="outline"/>}>Действия<ChevronDown/></DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-72 max-w-[90vw]">
          {canAssign && <DropdownMenuItem onClick={() => start("add")} className="items-start gap-3 p-2"><Plus className="mt-1 text-primary"/>
            <span>Назначить<span className="block text-xs text-muted-foreground">Добавить место работы или назначение</span></span></DropdownMenuItem>}
          {canAssign && !!movable.length && <DropdownMenuItem disabled={transferBlocked} onClick={() => start("transfer")} className="items-start gap-3 p-2"><ArrowRightLeft className="mt-1 text-primary"/>
            <span>Перевести<span className="block text-xs text-muted-foreground">Завершить работу в одном предприятии и начать в другом</span></span></DropdownMenuItem>}
        {rehirePlaces.length > 0 && <DropdownMenuItem className="items-start gap-3 p-2" onClick={() => setRehire(true)}>
          <UserPlus className="mt-1 text-primary" />
          <span>Принять повторно<span className="block text-xs text-muted-foreground">Начать новый период работы в прежнем предприятии</span></span>
        </DropdownMenuItem>}
        {canControl && <DropdownMenuItem className="items-start gap-3 p-2" onClick={() => setControl(true)}>
          <svg className="mt-1 size-4 text-primary" viewBox="0 0 24 24" fill="none" stroke="currentColor"
            strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M3 4.5L13 12 3 19.5Z M16 5V19 M21 5V19" />
          </svg>
          <span>Управлять доступом<span className="block text-xs text-muted-foreground">Приостановить или возобновить рабочий доступ</span></span>
        </DropdownMenuItem>}
        {dismissible.length > 0 && <DropdownMenuItem variant="destructive" className="items-start gap-3 p-2" onClick={() => setDismiss(true)}>
          <UserMinus className="mt-1 text-destructive" />
          <span>Уволить<span className="block text-xs text-muted-foreground">Завершить работу в выбранном предприятии</span></span>
        </DropdownMenuItem>}
        </DropdownMenuContent>
      </DropdownMenu>
    </CardAction>}
    {control && <EmployeeWorkAccess tenant={tenant} places={accessPlaces} name={name} onClose={() => setControl(false)} onResult={onResult} />}
    {rehire && <EmployeeRehire tenant={tenant} places={rehirePlaces} name={name} onClose={() => setRehire(false)} onResult={onResult} />}
    <EmployeeDismissal tenant={tenant} places={dismissible} name={name} open={dismiss} onClose={() => setDismiss(false)} onResult={onResult} />
    {failed && <div className="col-span-full"><ErrorMessage error={failed.error}/><Button variant="outline" onClick={() => failed.refetch()}>Повторить</Button></div>}
    {message && <Alert role="status" className={message.success
      ? "col-span-full mt-2 border-0 bg-green-500/10 text-primary"
      : "col-span-full mt-2 border-0 bg-[#fff3e5] text-[#a34409] dark:bg-[#382718] dark:text-[#ffb875]"}>
      {message.success ? <CircleCheck aria-hidden /> : <TriangleAlert aria-hidden />}
      <AlertTitle>{message.text}</AlertTitle>
    </Alert>}
    {pending.map(item => {
      const target = destinationFor(item, places);
      const ready = canContinue(item.operation);
      return <div key={item.operation.operationId}
        className="col-span-full mt-2 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-400/40 bg-amber-500/10 p-3 text-amber-900 dark:text-amber-200">
        <div className="flex min-w-40 flex-1 items-center gap-2 text-[13px] leading-[18px]">
          <Clock3 className="size-4 shrink-0"/>
          <div className="wrap-anywhere"><strong>Перевод не завершён</strong>
            <p className="mt-1">{ready
              ? (target ? "Приём в «" + target.name + "» оформлен." : "Новое место работы подтверждено.") +
                " Работа на предприятии «" + item.source.name + "» продолжается."
              : "Результат пока неизвестен. Проверьте состояние перевода из «" + item.source.name + "»."}</p>
          </div>
        </div>
        <EmployeeNoticeAction onClick={event => {
          noticeTrigger.current = event.currentTarget;
          save.reset();
          setMessage(undefined);
          setResume(item);
        }}>
          {ready ? "Продолжить перевод" : "Проверить состояние"}
        </EmployeeNoticeAction>
      </div>;
    })}
    <Sheet open={!!kind || !!resume} onOpenChange={v => {if (!v) cancel();}}>
      <SheetContent side="right" showCloseButton={false} initialFocus={title} finalFocus={() => noticeTrigger.current?.isConnected ? noticeTrigger.current : trigger.current}
        className={employeeSheetContentClassName + " gap-0 overflow-hidden text-sm"}>
        <SheetHeader className="shrink-0 gap-0 pb-3">
          <SheetTitle ref={title} tabIndex={-1} className="text-center leading-6 outline-none">{label}</SheetTitle>
          <SheetDescription className="mt-3 wrap-anywhere">{name}</SheetDescription>
        </SheetHeader>
        {choice && !uncertain && actor?.canAssign && !stale && !access.error ?
          <WorkAssignmentEditor key={choice.enterpriseId} inlineDraft={panel} existingAssignments={existing?.assignments} name={name} canEditRole={false}
            tenant={{...tenant,id:choice.enterpriseId,name:actor.name,role:actor.role,archived:actor.archived}}
            place={{enterpriseId:choice.enterpriseId,name:choice.name,role:"user",rows:[],requiresDepartment:!!actor.requiresDepartment}}
            onDirty={onDirty}/> : panel()}
      </SheetContent>
    </Sheet>
    <EmployeeConfirmationSheet open={confirm} onOpenChange={setConfirm} title="Отменить изменения?"
      description="Несохранённые изменения будут потеряны." cancelLabel="Продолжить" confirmLabel="Отменить" confirmVariant="outline" onConfirm={close}/>
  </>;
}
