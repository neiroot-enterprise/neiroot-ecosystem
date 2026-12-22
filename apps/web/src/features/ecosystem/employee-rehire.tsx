import { useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, APIError } from "@/shared/api/client";
import type { components } from "@/shared/api/schema.gen";
import { ErrorMessage, Busy } from "@/shared/ui/components";
import { ScrollArea } from "@/shared/ui/scroll-area";
import { Sheet, SheetContent, SheetHeader, SheetDescription, SheetTitle } from "@/shared/ui/sheet";
import { AssignmentFooter, EmployeeCardButton as Button, employeeSheetContentClassName } from "./employee-card-ui";
import { refreshEmployeeAssignmentViews } from "./employee-assignment-queries";
import { employeeAPI, type EmployeeScope } from "./employee-scope";
import { EmploymentPlaceChoice } from "./employment-place-choice";
import type { EmploymentNotice } from "./employee-dismissal";
import { WorkAssignmentEditor } from "./work-assignment-editor";
import { InvitationCopyButton, useInvitationCopy } from "./invitation-copy";
import type { Workplace } from "./workplace-role";

type Schema = components["schemas"];
type Placement = Schema["WorkPlacement"];

export function EmployeeRehire({ tenant, places, name, onResult, onClose }: {
  tenant: EmployeeScope;
  places: Workplace[];
  name: string;
  onResult: (result: EmploymentNotice) => void;
  onClose: () => void;
}) {
  const title = useRef<HTMLHeadingElement>(null);
  const client = useQueryClient();
  const [period, setPeriod] = useState("");
  const place = places.find(p => p.period?.id === period);
  const [invitation, setInvitation] = useState<string>();
  const copy = useInvitationCopy(invitation);
  const assign = !!place?.allowedActions.includes("assignOnRehire");
  const access = useQuery({
    queryKey: ["employee-access", tenant.subject, place?.enterpriseId],
    enabled: assign,
    queryFn: ({ signal }) => api<Schema["EnterpriseEmployeeAccess"]>(
      employeeAPI({ version: "v2", id: place!.enterpriseId }) + "/access", { signal }),
  });
  const save = useMutation({
    retry: false,
    gcTime: 0,
    mutationFn: async ({ target, placements }: { target: Workplace; placements: Placement[] }) => {
      const path = employeeAPI({ version: "v2", id: target.enterpriseId }) + "/" + target.employeeId + "/rehire";
      const input: Schema["WorkRehire"] = { previousPeriodId: target.period!.id, placements };
      const body = JSON.stringify(input);
      const storage = "neiroot-rehire:" + tenant.subject + ":" + path + ":" + body;
      const key = sessionStorage.getItem(storage) ?? crypto.randomUUID();
      sessionStorage.setItem(storage, key);
      const result = await api<Schema["WorkCreated"]>(path, {
        method: "POST", headers: { "Idempotency-Key": key }, body,
      });
      sessionStorage.removeItem(storage);
      return result;
    },
    onSuccess: async (result, { target }) => {
      onResult({ kind: "rehire", completed: true, enterprise: target.enterpriseId,
        message: "Начался новый период работы на предприятии «" + target.name + "»." });
      if (result.invitationUrl) setInvitation(result.invitationUrl);
      await Promise.all([
        refreshEmployeeAssignmentViews(client, ...new Set([tenant.id, target.enterpriseId])),
        client.invalidateQueries({ queryKey: ["employee-invitation", target.enterpriseId, target.employeeId] }),
        client.invalidateQueries({ queryKey: ["employee-rights", tenant.subject, target.enterpriseId] }),
      ]);
      if (!result.invitationUrl) onClose();
    },
    onError: async error => {
      if (error instanceof APIError && [403, 404, 409].includes(error.status)) {
        if (error.code === "period_changed") setPeriod("");
        await client.invalidateQueries({ queryKey: ["employee", tenant.id] });
      }
    },
  });
  function panel(fields?: ReactNode, placements: Placement[] = [], blocked = false) {
    return <>
      <ScrollArea className="min-h-0 flex-1">
        <div className="space-y-3 px-4 pb-4">
          <EmploymentPlaceChoice places={places} disabled={save.isPending} period={period}
            onSelect={value => { setPeriod(value); save.reset(); }} />
          <div className="space-y-1.5 rounded-lg bg-muted p-3">
            <p>Начнётся новый период работы с ролью «Пользователь».</p>
            <p className="text-muted-foreground">История сохранится. Прежние назначения и полномочия автоматически не восстановятся.</p>
            {place && <p className="text-muted-foreground">{place.connected
              ? "Аккаунт уже подключён. Новое приглашение не требуется."
              : "Для подключения будет создано новое приглашение."}</p>}
          </div>
          {fields && <div inert={save.isPending}>
            {fields}
            <p className="mt-1 text-muted-foreground">Отдел и должность можно указать сейчас или позже.</p>
          </div>}
          <ErrorMessage error={save.error} />
        </div>
      </ScrollArea>
      <AssignmentFooter>
        <Button variant="outline" disabled={save.isPending} onClick={onClose}>Отмена</Button>
        <Button disabled={!place || blocked || save.isPending}
          onClick={() => place && save.mutate({ target: place, placements })}>
          {save.isPending ? "Сохраняем…" : "Принять повторно"}
        </Button>
      </AssignmentFooter>
    </>;
  }
  const actor = access.data;
  return <Sheet open onOpenChange={next => { if (!next && !save.isPending) onClose(); }}>
    <SheetContent initialFocus={title} showCloseButton={false}
      className={employeeSheetContentClassName + " gap-0 overflow-hidden text-sm"}>
      <SheetHeader className="shrink-0 gap-0">
        <SheetTitle ref={title} tabIndex={-1} className="text-center leading-6 outline-none">Принять повторно</SheetTitle>
        <SheetDescription className="mt-3 wrap-anywhere">{name}</SheetDescription>
      </SheetHeader>
      {invitation ? <div className="space-y-3 px-4">
        <p role="status">Новый период работы начался. Передайте сотруднику приглашение.</p>
        <div className="flex items-center gap-2">
          <input className="min-w-0 flex-1 rounded-md border p-2" readOnly aria-label="Ссылка-приглашение"
            value={invitation} onFocus={event => event.currentTarget.select()} />
          <InvitationCopyButton {...copy} />
        </div>
        {copy.copyError && <p role="alert">Скопируйте ссылку вручную.</p>}
        <Button onClick={onClose}>Готово</Button>
      </div> : !place || !assign ? panel() : actor && !access.error ?
        <WorkAssignmentEditor key={period} place={place} name={name} inlineDraft={panel}
          tenant={{ ...tenant, id: place.enterpriseId, role: actor.role, name: actor.name, archived: actor.archived }} />
        : panel(access.error ? <ErrorMessage error={access.error} /> : <Busy />)}
    </SheetContent>
  </Sheet>;
}
