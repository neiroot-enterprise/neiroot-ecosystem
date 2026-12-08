import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, canManage } from "@/shared/api/client";
import type { components } from "@/shared/api/schema.gen";
import { Button } from "@/shared/ui/button";
import { Busy, ErrorMessage } from "@/shared/ui/components";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/shared/ui/sheet";
import { employeeAPI, type EmployeeScope } from "./employee-scope";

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
  const queryClient = useQueryClient();
  const personal = useQuery({
    queryKey: ["assignment-operation-enterprises"],
    queryFn: () => api<components["schemas"]["PersonalEcosystem"]>("/api/v2/me/ecosystem"),
    enabled: open,
  });
  const targets = personal.data?.enterprises.filter(item => item.id !== tenant.id && canManage(item.role)) ?? [];
  const departments = useQuery({
    queryKey: ["assignment-operation-departments", target],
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
        targetDepartmentId: department,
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
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["catalog", tenant.id] }),
  });
  const selectTarget = (id: string) => {
    setTarget(id);
    setDepartment("");
    setCopied(false);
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
          <SheetTitle>Назначение сотрудника</SheetTitle>
          <SheetDescription>Выберите действие или перетащите назначение на другое предприятие.</SheetDescription>
        </SheetHeader>
        <div className="space-y-4 px-4 pb-4">
          {!!sources.length && !action && (
            <ul aria-label="Действующие назначения" className="space-y-1">
              {sources.map(item => (
                <li key={item.departmentId ?? "enterprise"} draggable className="cursor-grab rounded-md border p-2"
                  onDragStart={event => {
                    event.dataTransfer.setData("application/x-neiroot-assignment", item.departmentId ?? "enterprise");
                    event.dataTransfer.effectAllowed = "copyMove";
                  }}>
                  {item.departmentName || tenant.name}
                </li>
              ))}
            </ul>
          )}
          {!action && targets.map(item => (
            <div key={item.id} className="rounded-md border p-2" onDragOver={event => {
              if (event.dataTransfer.types.includes("application/x-neiroot-assignment")) event.preventDefault();
            }} onDrop={event => {
              const value = event.dataTransfer.getData("application/x-neiroot-assignment");
              const id = value === "enterprise" ? "" : value;
              if (!value || !sources.some(item => (item.departmentId ?? "") === id)) return;
              event.preventDefault();
              selectTarget(item.id);
              setSource(id);
            }}>{item.name}</div>
          ))}
          {!action && <div className="flex flex-wrap gap-2">
            <Button onClick={() => setAction("add")}>Добавить назначение</Button>
            <Button variant="outline" disabled={!sources.length} onClick={() => {
              setSource(current => current || sources[0]?.departmentId || "");
              setAction("transfer");
            }}>Перевести</Button>
          </div>}
          {!action && target && <p className="text-sm">Выберите действие для «{targets.find(item => item.id === target)?.name}».</p>}
          {personal.isPending && open && <Busy />}
          <ErrorMessage error={personal.error || departments.error || mutation.error} />
          {action && <>
            {action === "transfer" && <label className="grid gap-1">
              Откуда
              <select aria-label="Откуда" className={selectClass} value={source} disabled={mutation.isPending || !!mutation.data} onChange={event => setSource(event.target.value)}>
                {sources.map(item => <option key={item.departmentId ?? "enterprise"} value={item.departmentId ?? ""}>{item.departmentName || tenant.name}</option>)}
              </select>
            </label>}
            <label className="grid gap-1">
              Предприятие
              <select aria-label="Предприятие" className={selectClass} value={target} disabled={mutation.isPending || !!mutation.data} onChange={event => selectTarget(event.target.value)}>
                <option value="">Выберите предприятие</option>
                {targets.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            </label>
            <label className="grid gap-1">
              Отдел
              <select aria-label="Отдел" className={selectClass} value={department} disabled={!target || mutation.isPending || !!mutation.data} onChange={event => setDepartment(event.target.value)}>
                <option value="">Выберите отдел</option>
                {departments.data?.items.filter(item => !item.archived && !item.effectiveArchived).map(item =>
                  <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            </label>
            <p className="text-sm text-muted-foreground">{action === "add" ? "Прежнее назначение сохранится." : "Исходное назначение завершится после успешного оформления в новом отделе."}</p>
            {mutation.data?.state === "awaiting_invitation" && <div className="space-y-2" role="status">
              <p>Ожидаем принятия приглашения сотрудником.</p>
              {mutation.data.invitationUrl && <>
                <input aria-label="Ссылка-приглашение" className={selectClass} value={mutation.data.invitationUrl} readOnly onFocus={event => event.currentTarget.select()} />
                <Button variant="outline" onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(mutation.data!.invitationUrl!);
                    setCopied(true);
                  } catch {
                    setCopied(false);
                  }
                }}>{copied ? "Ссылка скопирована" : "Скопировать ссылку"}</Button>
              </>}
            </div>}
            {mutation.data?.state === "completed" ? <p role="status">{action === "add" ? "Назначение добавлено." : "Перевод оформлен."}</p> :
              <Button disabled={!target || !department || mutation.isPending} onClick={() => mutation.mutate()}>
                {mutation.isPending ? "Сохраняем…" : mutation.data ? "Проверить состояние" : action === "add" ? "Добавить назначение" : "Перевести"}
              </Button>}
          </>}
        </div>
      </SheetContent>
    </Sheet>
  );
}
