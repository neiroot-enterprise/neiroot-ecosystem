import { EmployeeWorkAccess, accessAction } from "./employee-work-access";
import { EmployeeRehire } from "./employee-rehire";
import { ArrowRightLeft, ChevronDown, Plus, UserMinus, UserPlus } from "lucide-react";
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuItem, DropdownMenuContent } from "@/shared/ui/dropdown-menu";
import { EmployeeDismissal, type EmploymentNotice } from "./employee-dismissal";
import type { Workplace } from "./workplace-role";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, canManage } from "@/shared/api/client";
import type { components } from "@/shared/api/schema.gen";
import { SelectField } from "@/shared/ui/select";
import { Button } from "@/shared/ui/button";
import { Busy, ErrorMessage } from "@/shared/ui/components";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/shared/ui/sheet";
import { employeeSheetContentClassName } from "./employee-card-ui";
import { employeeAPI, type EmployeeScope } from "./employee-scope";
import { refreshEmployeeAssignmentViews } from "./employee-assignment-queries";

type Assignment = components["schemas"]["AssignmentView"];
type Action = "add" | "transfer";
type Result = components["schemas"]["EnterpriseAssignmentOperationResult"];

export function EmployeeAssignmentOperation({ tenant, employee, assignments, name, places, accessPlaces, rehirePlaces, onResult }: {
  name: string;
  places: Workplace[];
  accessPlaces: Workplace[];
  rehirePlaces: Workplace[];
  onResult: (result: EmploymentNotice) => void;
  tenant: EmployeeScope;
  employee: string;
  assignments?: Assignment[];
}) {
  const [access, setAccess] = useState(false);
  const canControl = accessPlaces.some(accessAction);
  const [rehire, setRehire] = useState(false);
  const [dismiss, setDismiss] = useState(false);
  const [open, setOpen] = useState(false);
  const [action, setAction] = useState<Action>();
  const [source, setSource] = useState("");
  const [target, setTarget] = useState("");
  const [department, setDepartment] = useState("");
  const [copied, setCopied] = useState(false);
  const [result, setResult] = useState<Result>();
  const queryClient = useQueryClient();
  const personal = useQuery({
    queryKey: ["assignment-operation-enterprises", tenant.subject],
    queryFn: () => api<components["schemas"]["PersonalEcosystem"]>("/api/v2/me/ecosystem"),
    enabled: open,
  });
  const targets = personal.data?.enterprises.filter(item => item.id !== tenant.id && canManage(item.role)) ?? [];
  const departments = useQuery({
    queryKey: ["assignment-operation-departments", tenant.subject, target],
    queryFn: () => api<components["schemas"]["CatalogList"]>(`/api/v2/enterprises/${target}/employees/departments`),
    enabled: open && !!target,
  });
  const active = (assignments ?? []).filter(item => !item.archived);
  const sources = active.filter(item => item.departmentId || active.length === 1);
  const mutation = useMutation({
    mutationFn: async () => {
      const input: components["schemas"]["EnterpriseAssignmentOperationInput"] = {
        sourceDepartmentId: action === "transfer" ? source : "",
        targetEnterpriseId: target,
        targetDepartmentId: department || null,
        keepSource: action === "add",
      };
      const path = `${employeeAPI(tenant)}/${employee}/assignment-operations`;
      const storageKey = `neiroot-assignment:${path}:${JSON.stringify(input)}`;
      const key = sessionStorage.getItem(storageKey) ?? crypto.randomUUID();
      sessionStorage.setItem(storageKey, key);
      const result = await api<Result>(path, { method: "POST", headers: { "Idempotency-Key": key }, body: JSON.stringify(input) });
      if (result.state === "completed") sessionStorage.removeItem(storageKey);
      return result;
    },
    onSuccess: async next => {
      if (next.state === "completed") {
        await refreshEmployeeAssignmentViews(queryClient, tenant.id, target);
      }
      setResult(next);
    },
  });
  const invitationUrl = result?.state === "awaiting_invitation" ? result.invitationUrl : undefined;
  const selectTarget = (id: string) => {
    setTarget(id);
    setDepartment("");
    setCopied(false);
    setResult(undefined);
    mutation.reset();
  };
  return <>
    {(canControl || assignments || places.length > 0 || rehirePlaces.length > 0) && <DropdownMenu>
      <DropdownMenuTrigger render={<Button className="h-6 gap-1 px-2 text-xs" variant="outline" />}>
        Действия<ChevronDown />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72 max-w-[90vw]">
        {assignments && <DropdownMenuItem className="items-start gap-3 p-2" onClick={() => {
          setAction("add"); setOpen(true);
        }}>
          <Plus className="mt-1 text-primary" />
          <span>Назначить<span className="block text-xs text-muted-foreground">Добавить место работы или назначение</span></span>
        </DropdownMenuItem>}
        {!!sources.length && <DropdownMenuItem className="items-start gap-3 p-2" onClick={() => {
          setSource(sources[0].departmentId ?? ""); setAction("transfer"); setOpen(true);
        }}>
          <ArrowRightLeft className="mt-1 text-primary" />
          <span>Перевести<span className="block text-xs text-muted-foreground">Перевести сотрудника в другое предприятие</span></span>
        </DropdownMenuItem>}
        {rehirePlaces.length > 0 && <DropdownMenuItem className="items-start gap-3 p-2" onClick={() => setRehire(true)}>
          <UserPlus className="mt-1 text-primary" />
          <span>Принять повторно<span className="block text-xs text-muted-foreground">Начать новый период работы в прежнем предприятии</span></span>
        </DropdownMenuItem>}
        {canControl && <DropdownMenuItem className="items-start gap-3 p-2" onClick={() => setAccess(true)}>
          <svg className="mt-1 size-4 text-primary" viewBox="0 0 24 24" fill="none" stroke="currentColor"
            strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M3 4.5L13 12 3 19.5Z M16 5V19 M21 5V19" />
          </svg>
          <span>Управлять доступом<span className="block text-xs text-muted-foreground">Приостановить или возобновить рабочий доступ</span></span>
        </DropdownMenuItem>}
        {places.length > 0 && <DropdownMenuItem variant="destructive" className="items-start gap-3 p-2" onClick={() => setDismiss(true)}>
          <UserMinus className="mt-1 text-destructive" />
          <span>Уволить<span className="block text-xs text-muted-foreground">Завершить работу в выбранном предприятии</span></span>
        </DropdownMenuItem>}
      </DropdownMenuContent>
    </DropdownMenu>}
    {access && <EmployeeWorkAccess tenant={tenant} places={accessPlaces} name={name} onClose={() => setAccess(false)} onResult={onResult} />}
    {rehire && <EmployeeRehire tenant={tenant} places={rehirePlaces} name={name} onClose={() => setRehire(false)} onResult={onResult} />}
    <EmployeeDismissal tenant={tenant} places={places} name={name} open={dismiss} onClose={() => setDismiss(false)} onResult={onResult} />
    <Sheet open={open} onOpenChange={next => {
      if (mutation.isPending) return;
      setOpen(next);
      if (!next) {
        setAction(undefined);
        setSource("");
        selectTarget("");
      }
    }}>
      <SheetContent side="right" className={employeeSheetContentClassName + " overflow-y-auto"}>
        <SheetHeader>
          <SheetTitle>{action === "add" ? "Добавить назначение" : action === "transfer" ? "Перевести сотрудника" : "Назначение сотрудника"}</SheetTitle>
          <SheetDescription>
            {action === "add" ? "Выберите предприятие. Отдел можно указать при необходимости." :
              action === "transfer" ? "Выберите исходное назначение и новый отдел." :
                "Добавьте ещё одно назначение или оформите перевод."}
          </SheetDescription>
        </SheetHeader>
        <div className="space-y-4 px-4 pb-4">
          {personal.isPending && open && <Busy />}
          <ErrorMessage error={personal.error || departments.error || mutation.error} />
          {action && <>
            {action === "transfer" && <SelectField
              label="Откуда" value={source} onValueChange={setSource}
              disabled={mutation.isPending || !!result}
              items={sources.map(item => ({ value: item.departmentId ?? "", label: item.departmentName || tenant.name }))}
            />}
            <SelectField
              label="Предприятие" value={target} onValueChange={selectTarget}
              disabled={mutation.isPending || !!result}
              items={[{ value: "", label: "Выберите предприятие" }, ...targets.map(item => ({ value: item.id, label: item.name }))]}
            />
            <SelectField
              label="Отдел" value={department} onValueChange={setDepartment}
              disabled={!target || mutation.isPending || !!result}
              items={[
                { value: "", label: action === "add" ? "Без привязки к отделу" : "Выберите отдел" },
                ...(departments.data?.items ?? []).filter(item => !item.archived && !item.effectiveArchived)
                  .map(item => ({ value: item.id, label: item.name })),
              ]}
            />
            <p className="text-sm text-muted-foreground">{action === "add" ? "Прежнее назначение сохранится." : "Исходное назначение завершится после успешного оформления в новом отделе."}</p>
            {result?.state === "awaiting_invitation" && <div className="space-y-2" role="status">
              <p>Ожидаем принятия приглашения сотрудником.</p>
              {invitationUrl && (
                <input aria-label="Ссылка-приглашение" className="w-full rounded-md border bg-background p-2 text-sm" value={invitationUrl} readOnly onFocus={event => event.currentTarget.select()} />
              )}
            </div>}
            {result?.state === "completed" ? <p role="status" className="font-medium text-green-700 dark:text-green-300">{action === "add" ? "Назначение добавлено." : "Перевод оформлен."}</p> : (
              <div className="flex items-stretch gap-2">
                <Button className={invitationUrl ? "h-auto min-h-9 min-w-0 flex-1 whitespace-normal" : undefined}
                  disabled={!target || (action === "transfer" && !department) || mutation.isPending} onClick={() => mutation.mutate()}>
                  {result ? "Проверить состояние" : mutation.isPending ? "Сохраняем…" : action === "add" ? "Добавить назначение" : "Перевести"}
                </Button>
                {invitationUrl && (
                  <Button variant="outline" className="h-auto min-h-9 min-w-0 flex-1 whitespace-normal" onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(invitationUrl);
                      setCopied(true);
                    } catch {
                      setCopied(false);
                    }
                  }}>{copied ? "Ссылка скопирована" : "Скопировать ссылку"}</Button>
                )}
              </div>
            )}
          </>}
        </div>
      </SheetContent>
    </Sheet>
  </>;
}
