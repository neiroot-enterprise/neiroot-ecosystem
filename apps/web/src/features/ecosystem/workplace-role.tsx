import { useLayoutEffect, useEffect, useId, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Save, X } from "lucide-react";
import { api, APIError } from "@/shared/api/client";
import type { components } from "@/shared/api/schema.gen";
import { Button } from "@/shared/ui/button";
import { ErrorMessage } from "@/shared/ui/components";
import { employeeAPI } from "./employee-scope";
import { assignmentPencilClassName } from "./employee-card-ui";
import { RoleBadge } from "./employee-role-badge";
import { EmployeeRolePicker } from "./employee-role-picker";
import { EmployeeTooltip } from "./employee-tooltip";

export type Workplace = components["schemas"]["WorkPlace"];
type Draft = { role: "user" | "admin"; periodId: string; employeeId: string };

export function WorkplaceRole({ place, subject, onDirty }: {
  place: Workplace;
  subject?: string;
  onDirty: (enterprise: string, dirty: boolean) => void;
}) {
  const { enterpriseId, employeeId, name, role, period } = place;
  const path = employeeAPI({ id: enterpriseId, version: "v2" });
  const client = useQueryClient();
  const id = useId();
  const keyboardEdit = useRef(false);
  const pencil = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<Draft>();
  const editing = !!draft;
  useLayoutEffect(() => { if (editing) input.current?.focus(); }, [editing]);
  const dirty = !!draft && draft.role !== role;
  useEffect(() => {
    onDirty(enterpriseId, dirty);
    return () => onDirty(enterpriseId, false);
  }, [dirty, enterpriseId, onDirty]);
  const eligible = period?.state === "open" && (role === "admin" || role === "user");
  const access = useQuery({
    queryKey: ["employee-access", subject, enterpriseId],
    queryFn: ({ signal }) => api<components["schemas"]["EnterpriseEmployeeAccess"]>(path + "/access", { signal }),
    enabled: eligible,
  });
  const editable = eligible && !access.error && access.data?.role === "owner" &&
    !access.data.archived && access.data.employeeId !== employeeId;
  const stale = draft && (draft.employeeId !== employeeId || draft.periodId !== period?.id);
  function close() {
    setDraft(undefined);
    requestAnimationFrame(() => pencil.current?.focus());
  }
  const save = useMutation({
    mutationFn: (change: Draft) => api<void>(path + "/" + change.employeeId + "/role", {
      method: "PATCH",
      body: JSON.stringify({ role: change.role, periodId: change.periodId }),
    }),
    onSuccess: async () => {
      await Promise.all(["employee", "employees", "session"].map(key =>
        client.invalidateQueries({ queryKey: [key] })));
      close();
    },
    onError: () => client.invalidateQueries({ queryKey: ["employee"] }),
  });
  const conflict = stale || (save.error instanceof APIError && save.error.code === "period_changed");
  return (
    <div className="flex max-w-full flex-wrap items-center gap-1.5 max-[540px]:basis-full"
      onBlur={event => {
        if (!draft || dirty || save.isPending || conflict || event.currentTarget.contains(event.relatedTarget)) return;
        // Outside interaction owns the next focus. Do not send it back to the pencil.
        setDraft(undefined);
      }}
      onPointerDownCapture={() => { keyboardEdit.current = false; }}
      onKeyDownCapture={event => {
        if (event.key !== "Escape") keyboardEdit.current = true;
        if (event.key !== "Escape" || !draft || save.isPending || event.nativeEvent.isComposing) return;
        // Handle cancellation before the combobox consumes Escape.
        event.preventDefault();
        event.stopPropagation();
        if (keyboardEdit.current) close();
        else setDraft(undefined);
      }}>
      {!draft ? <>
        <RoleBadge role={role} />
        {editable && <EmployeeTooltip label="Изменить роль" side="bottom">
          <Button ref={pencil} size="icon-sm" variant="ghost" className={assignmentPencilClassName}
            aria-label={`Изменить роль в «${name}»`} disabled={save.isPending}
            onClick={event => {
              keyboardEdit.current = event.detail === 0;
              save.reset();
              setDraft({ role, employeeId, periodId: period.id });
            }}>
            <Pencil aria-hidden />
          </Button>
        </EmployeeTooltip>}
      </> : <>
        <div className="w-[156px] min-w-0 max-[540px]:w-[166px] [&_[data-slot=input-group]]:h-7 max-[540px]:[&_[data-slot=input-group]]:h-8 [&_input]:text-[13px]! max-[540px]:[&_input]:text-sm!">
          <EmployeeRolePicker id={id} inputRef={input} label={`Роль в «${name}»`} value={draft.role}
            disabled={save.isPending || !editable || conflict}
            onValueChange={value => setDraft({ ...draft, role: value })} />
        </div>
        <EmployeeTooltip label="Сохранить роль" side="bottom">
          <Button size="icon-sm" className="size-7 max-[540px]:size-8" aria-label={`Сохранить роль в «${name}»`}
            disabled={!editable || conflict || draft.role === role || save.isPending}
            onClick={() => save.mutate(draft)}>
            <Save aria-hidden />
          </Button>
        </EmployeeTooltip>
        <EmployeeTooltip label="Отменить изменение роли" side="bottom">
          <Button size="icon-sm" variant="ghost" className="size-7 max-[540px]:size-8"
            aria-label={`Отменить изменение роли в «${name}»`} disabled={save.isPending} onClick={close}>
            <X aria-hidden />
          </Button>
        </EmployeeTooltip>
        {conflict ? <p role="alert" className="basis-full text-sm text-destructive">
          Период работы изменился. Отмените правку и проверьте карточку.
        </p> : <ErrorMessage error={save.error} />}
      </>}
    </div>
  );
}
