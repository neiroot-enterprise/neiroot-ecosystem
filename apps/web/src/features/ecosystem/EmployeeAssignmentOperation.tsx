import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, canManage } from "@/shared/api/client";
import type { components } from "@/shared/api/schema.gen";
import { Button } from "@/shared/ui/button";
import { Busy, ErrorMessage } from "@/shared/ui/components";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/shared/ui/sheet";
import { employeeAPI, type EmployeeScope } from "./employee-scope";
import { refreshEmployeeAssignmentViews } from "./employee-assignment-queries";

type Assignment = components["schemas"]["AssignmentView"];
type Action = "add" | "transfer";
type Result = components["schemas"]["EnterpriseAssignmentOperationResult"];
const selectClass = "w-full rounded-md border bg-background p-2 text-sm";

export function EmployeeAssignmentOperation({ tenant, employee, assignments }: {
  tenant: EmployeeScope;
  employee: string;
  assignments: Assignment[];
}) {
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
  const active = assignments.filter(item => !item.archived);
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
  return (
    <Sheet open={open} onOpenChange={next => {
      if (mutation.isPending) return;
      setOpen(next);
      if (!next) {
        setAction(undefined);
        setSource("");
        selectTarget("");
      }
    }}>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>Действия</Button>
      <SheetContent side="right" className="overflow-y-auto">
        <SheetHeader>
          <SheetTitle>{action === "add" ? "Добавить назначение" : action === "transfer" ? "Перевести сотрудника" : "Назначение сотрудника"}</SheetTitle>
          <SheetDescription>
            {action === "add" ? "Выберите предприятие. Отдел можно указать при необходимости." :
              action === "transfer" ? "Выберите исходное назначение и новый отдел." :
                "Добавьте ещё одно назначение или оформите перевод."}
          </SheetDescription>
        </SheetHeader>
        <div className="space-y-4 px-4 pb-4">
          {!action && <div className="flex flex-wrap gap-2">
            <Button onClick={() => setAction("add")}>Добавить назначение</Button>
            <Button variant="outline" disabled={!sources.length} onClick={() => {
              setSource(sources[0]?.departmentId ?? "");
              setAction("transfer");
            }}>Перевести</Button>
          </div>}
          {personal.isPending && open && <Busy />}
          <ErrorMessage error={personal.error || departments.error || mutation.error} />
          {action && <>
            {action === "transfer" && <label className="grid gap-1">
              Откуда
              <select aria-label="Откуда" className={selectClass} value={source} disabled={mutation.isPending || !!result} onChange={event => setSource(event.target.value)}>
                {sources.map(item => <option key={item.departmentId ?? "enterprise"} value={item.departmentId ?? ""}>{item.departmentName || tenant.name}</option>)}
              </select>
            </label>}
            <label className="grid gap-1">
              Предприятие
              <select aria-label="Предприятие" className={selectClass} value={target} disabled={mutation.isPending || !!result} onChange={event => selectTarget(event.target.value)}>
                <option value="">Выберите предприятие</option>
                {targets.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            </label>
            <label className="grid gap-1">
              Отдел
              <select aria-label="Отдел" className={selectClass} value={department} disabled={!target || mutation.isPending || !!result} onChange={event => setDepartment(event.target.value)}>
                <option value="">{action === "add" ? "Без привязки к отделу" : "Выберите отдел"}</option>
                {departments.data?.items.filter(item => !item.archived && !item.effectiveArchived).map(item =>
                  <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            </label>
            <p className="text-sm text-muted-foreground">{action === "add" ? "Прежнее назначение сохранится." : "Исходное назначение завершится после успешного оформления в новом отделе."}</p>
            {result?.state === "awaiting_invitation" && <div className="space-y-2" role="status">
              <p>Ожидаем принятия приглашения сотрудником.</p>
              {invitationUrl && (
                <input aria-label="Ссылка-приглашение" className={selectClass} value={invitationUrl} readOnly onFocus={event => event.currentTarget.select()} />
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
  );
}
