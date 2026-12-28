import { CirclePause } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, Navigate, useBlocker } from "react-router-dom";
import { APIError, api } from "@/shared/api/client";
import type { components } from "@/shared/api/schema.gen";
import { Button, buttonVariants } from "@/shared/ui/button";
import { Busy, ErrorMessage } from "@/shared/ui/components";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/shared/ui/select";
import { CatalogPage } from "./Catalog";
import { CreateEmployee, EmployeeCard, Employees } from "./Employees";
import { refreshEmployeeAssignmentViews } from "./employee-assignment-queries";
import { EmployeeConfirmationSheet } from "./employee-confirmation-sheet";
import { employeeAPI, enterpriseEmployeesPage, type EmployeeScope } from "./employee-scope";

type Access = components["schemas"]["EnterpriseEmployeeAccess"];
export function useWorkspaceEmployeeAccess(subject: string, enterpriseId?: string) {
  return useQuery({
    queryKey: ["employee-access", subject, enterpriseId],
    refetchInterval: 10_000,
    retry: false,
    queryFn: enterpriseId ? ({ signal }) => api<Access>(`${employeeAPI({ version: "v2", id: enterpriseId })}/access`, { signal }) : skipToken,
  });
}

export function WorkspaceEmployees({ enterpriseId, employeeId, subject, access }: {
  enterpriseId: string; employeeId?: string; subject: string; access: ReturnType<typeof useWorkspaceEmployeeAccess>;
}) {
  const page = enterpriseEmployeesPage(enterpriseId);
  const scope = { version: "v2" as const, id: enterpriseId };
  const [dirty, setDirtyState] = useState(false);
  const dirtyRef = useRef(false);
  const setDirty = useCallback((value: boolean) => {
    // Saving can navigate before React renders the updated dirty state.
    dirtyRef.current = value;
    setDirtyState(value);
  }, []);
  const blocker = useBlocker(({ currentLocation, nextLocation }) =>
    dirtyRef.current && currentLocation.pathname !== nextLocation.pathname);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      if (dirtyRef.current) event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  if (access.isPending) return <div className={!employeeId ? "p-4" : undefined}><Busy /></div>;
  if (access.error instanceof APIError && access.error.code === "onboarding_required") {
    return <Navigate to="/ecosystem/structure" replace />;
  }
  if (access.error instanceof APIError && access.error.code === "work_access_suspended") {
    return <div role="status" className="m-4 flex max-w-xl items-start gap-3 rounded-xl border bg-card p-4 text-sm">
      <CirclePause aria-hidden="true" className="size-5 shrink-0 text-amber-700 dark:text-amber-300" />
      <div><h1 className="font-semibold">Рабочий доступ приостановлен</h1>
        <p className="mt-1 text-muted-foreground">{access.error.message.replace(/^Рабочий доступ приостановлен\. /, "")}</p>
      </div>
    </div>;
  }
  if (access.error || !access.data) {
    return <div className={!employeeId ? "space-y-3 p-4" : "space-y-3"}><ErrorMessage error={access.error} /><Button variant="outline" onClick={() => void access.refetch()}>Повторить</Button></div>;
  }
  const { name, role, archived, employeeId: own } = access.data;
  const tenant: EmployeeScope = { ...scope, name, role, archived, subject, canHire: access.data.canHire || role === "owner" };
  if (role === "user" && !employeeId && own && !tenant.canHire) return <Navigate to={`${page}/${own}`} replace />;
  return (
    <>
      {employeeId === "new" ? <CreateEmployee tenant={tenant} onDirty={setDirty} />
        : employeeId ? <EmployeeCard key={employeeId} tenant={tenant} id={employeeId} onDirty={setDirty} />
        : role === "owner" ? <Employees tenant={tenant}
            toolbar={!archived && !own && <AssignOwner tenant={tenant} />}
            renderInEnterprise={list => <CatalogPage kind="businesses"
              tenant={{ id: subject, name, role, version: "v2" }} employeeTab={list} />} />
        : <Employees tenant={tenant} toolbar={
            <Link className={buttonVariants({ variant: "ghost" })} to="/ecosystem/employees">К списку сотрудников</Link>
          } />}
      <EmployeeConfirmationSheet
        open={blocker.state === "blocked"}
        onOpenChange={open => { if (!open && blocker.state === "blocked") blocker.reset(); }}
        title="Есть несохранённые данные"
        description="Покинуть форму и отменить введённые изменения?"
        cancelLabel="Продолжить"
        confirmLabel="Покинуть"
        destructive
        onConfirm={() => { setDirty(false); if (blocker.state === "blocked") blocker.proceed(); }}
      />
    </>
  );
}

function AssignOwner({ tenant }: { tenant: EmployeeScope }) {
  const [open, setOpen] = useState(false);
  const [department, setDepartment] = useState("enterprise");
  const client = useQueryClient();
  const departments = useQuery({
    queryKey: ["catalog", tenant.id, `${employeeAPI(tenant)}/departments`],
    queryFn: ({ signal }) => api<components["schemas"]["CatalogList"]>(`${employeeAPI(tenant)}/departments`, { signal }),
    enabled: open,
  });
  const items = [
    { value: "enterprise", label: "Без отдела" },
    ...(departments.data?.items ?? [])
      .filter(item => !item.effectiveArchived)
      .map(item => ({ value: item.id, label: item.name })),
  ];
  const save = useMutation({
    mutationFn: () => api(`${employeeAPI(tenant)}/owner/assignments`, {
      method: "PUT",
      body: JSON.stringify({ departmentId: department === "enterprise" ? null : department }),
    }),
    onSuccess: async () => {
      await Promise.all([
        refreshEmployeeAssignmentViews(client, tenant.id),
        client.invalidateQueries({ queryKey: ["employee-access"] }),
      ]);
      setOpen(false);
    },
  });
  return open ? (
    <form className="flex min-w-0 max-w-full flex-wrap items-center gap-2" onSubmit={event => { event.preventDefault(); save.mutate(); }}>
      <Select items={items} value={department} onValueChange={value => setDepartment(value ?? "enterprise")}>
        <SelectTrigger aria-label="Отдел для назначения" className="min-w-0 max-w-full">
          <SelectValue className="min-w-0 truncate block!" />
        </SelectTrigger>
        <SelectContent fitContent>
          {items.map(item => (
            <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Button type="submit" disabled={save.isPending}>Назначить</Button>
      <Button type="button" variant="ghost" disabled={save.isPending} onClick={() => { setOpen(false); save.reset(); }}>Отмена</Button>
      <ErrorMessage error={save.error || departments.error} />
    </form>
  ) : (
    <Button variant="outline" onClick={() => { setDepartment("enterprise"); setOpen(true); }}>Назначить себя</Button>
  );
}
