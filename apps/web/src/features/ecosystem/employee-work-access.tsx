import { useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, APIError } from "@/shared/api/client";
import type { components } from "@/shared/api/schema.gen";
import { ErrorMessage } from "@/shared/ui/components";
import { ScrollArea } from "@/shared/ui/scroll-area";
import { Sheet, SheetContent, SheetHeader, SheetDescription, SheetTitle } from "@/shared/ui/sheet";
import { AssignmentFooter, EmployeeCardButton, employeeSheetContentClassName } from "./employee-card-ui";
import { refreshEmployeeAssignmentViews } from "./employee-assignment-queries";
import type { EmploymentNotice } from "./employee-dismissal";
import { EmploymentPlaceChoice } from "./employment-place-choice";
import { employeeAPI, type EmployeeScope } from "./employee-scope";
import type { Workplace } from "./workplace-role";

export function accessAction(place: Workplace) {
  if (place.allowedActions?.includes("resumeAccess")) return "resume";
  if (place.allowedActions?.includes("suspendAccess")) return "suspend";
}

function accessDetail(place: Workplace) {
  const manual = accessAction(place) === "resume";
  const label = place.dismissalRequest?.state === "awaiting_decision"
    ? manual ? "Два ограничения · Требуется решение по увольнению" : "Приостановлен до решения по увольнению"
    : place.suspensionReason
    ? manual ? "Два ограничения · Увольнение ожидает сверки" : "Приостановлен до сверки увольнения"
    : manual ? "Приостановлен вручную" : "Доступ действует";
  return <span className={"block text-xs " + (place.workAccessSuspended ? "text-amber-800 dark:text-amber-300" : "text-primary")}>{label}</span>;
}

export function EmployeeWorkAccess({ tenant, name, places, onClose, onResult }: {
  tenant: EmployeeScope;
  name: string;
  places: Workplace[];
  onClose: () => void;
  onResult: (result: EmploymentNotice) => void;
}) {
  const title = useRef<HTMLHeadingElement>(null);
  const client = useQueryClient();
  const [choice, setChoice] = useState<Workplace>();
  const selected = choice && places.find(place => place.period?.id === choice.period?.id &&
    place.workAccessVersion === choice.workAccessVersion && accessAction(place) === accessAction(choice));
  const pause = selected && accessAction(selected) === "suspend";
  const save = useMutation({
    retry: false,
    mutationFn: async (place: Workplace) => {
      const path = employeeAPI({ version: "v2", id: place.enterpriseId }) + "/" + place.employeeId + "/work-access";
      const input: components["schemas"]["WorkAccessChange"] = {
        periodId: place.period!.id, version: place.workAccessVersion!, action: accessAction(place)!,
      };
      return api<components["schemas"]["WorkAccessState"]>(path, { method: "POST", body: JSON.stringify(input) });
    },
    onSuccess: async (result, place) => {
      const held = result.suspended && accessAction(place) === "resume";
      const message = held ? "Ручное ограничение снято. В «" + place.name + "» доступ по-прежнему приостановлен по запросу на увольнение."
        : "«" + place.name + "» · Рабочий доступ " + (result.suspended ? "приостановлен." : "возобновлён по действующим правам.");
      onResult({ kind: "access", enterprise: place.enterpriseId, message, completed: !result.suspended });
      await refreshEmployeeAssignmentViews(client, ...new Set([tenant.id, place.enterpriseId]));
      onClose();
    },
    onError: async error => {
      if (error instanceof APIError && [403, 404, 409].includes(error.status)) {
        setChoice(undefined);
        await client.invalidateQueries({ queryKey: ["employee", tenant.id] });
      }
    },
  });
  return <Sheet open onOpenChange={next => { if (!next && !save.isPending) onClose(); }}>
    <SheetContent initialFocus={title} showCloseButton={!save.isPending}
      className={employeeSheetContentClassName + " gap-0 overflow-hidden text-sm"}>
      <SheetHeader className="shrink-0 gap-0">
        <SheetTitle ref={title} tabIndex={-1} className="text-center leading-6 outline-none">Управление рабочим доступом</SheetTitle>
        <SheetDescription className="mt-3 wrap-anywhere">{name}</SheetDescription>
      </SheetHeader>
      <ScrollArea className="min-h-0 flex-1">
        <div className="space-y-4 px-4 pb-4">
          <EmploymentPlaceChoice places={places} period={selected?.period?.id ?? ""} disabled={save.isPending}
            detail={accessDetail} isDisabled={place => !accessAction(place)}
            onSelect={value => { setChoice(places.find(place => place.period?.id === value)); save.reset(); }} />
          {choice && !selected && !save.isPending && <p role="status">Состояние изменилось. Выберите предприятие ещё раз.</p>}
          {selected && <div aria-live="polite" className="space-y-2 rounded-lg bg-muted p-3 wrap-anywhere">
            {pause ? <>
              <p>Рабочий доступ в «{selected.name}» приостановится до ручного возобновления.</p>
              <p className="text-muted-foreground">Роль и назначения сохранятся. Личный кабинет и другие предприятия останутся доступны.</p>
            </> : selected.suspensionReason ? <>
              <p className="font-medium text-amber-800 dark:text-amber-300">Рабочий доступ останется приостановленным</p>
              <p>{selected.suspensionReason} Вы снимете только ручное ограничение.</p>
            </> : <>
              <p>Рабочий доступ в «{selected.name}» возобновится с учётом текущей роли и назначений.</p>
              <p className="text-muted-foreground">Права, отозванные за время приостановки, автоматически не вернутся.</p>
            </>}
          </div>}
          <ErrorMessage error={save.error} />
        </div>
      </ScrollArea>
      <AssignmentFooter>
        <EmployeeCardButton variant="outline" disabled={save.isPending} onClick={onClose}>Отмена</EmployeeCardButton>
        <EmployeeCardButton disabled={!selected || save.isPending} onClick={() => selected && save.mutate(selected)}
          className={pause ? "bg-amber-700 text-white hover:bg-amber-800" : undefined}>
          {save.isPending ? "Сохраняем…" : !selected ? "Подтвердить" : pause ? "Приостановить"
            : selected.suspensionReason ? "Снять ручное ограничение" : "Возобновить"}
        </EmployeeCardButton>
      </AssignmentFooter>
    </SheetContent>
  </Sheet>;
}
