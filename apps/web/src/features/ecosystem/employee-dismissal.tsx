import { useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, APIError } from "@/shared/api/client";
import type { components } from "@/shared/api/schema.gen";
import { ErrorMessage } from "@/shared/ui/components";
import { RadioGroup, RadioGroupItem } from "@/shared/ui/radio-group";
import { ScrollArea } from "@/shared/ui/scroll-area";
import { Sheet, SheetContent, SheetHeader, SheetDescription, SheetTitle } from "@/shared/ui/sheet";
import { AssignmentFooter, EmployeeCardButton, employeeSheetContentClassName } from "./employee-card-ui";
import { refreshEmployeeAssignmentViews, refreshEmployeeCards, workspaceAssignmentKey } from "./employee-assignment-queries";
import { employeeAPI, type EmployeeScope } from "./employee-scope";
import type { Workplace } from "./workplace-role";

type Operation = components["schemas"]["WorkOperation"];
export type DismissalNotice = { enterprise: string; message: string; completed: boolean };

export function EmployeeDismissal({ tenant, name, places, open, onClose, onResult }: {
  tenant: EmployeeScope;
  name: string;
  places: Workplace[];
  open: boolean;
  onClose: () => void;
  onResult: (result: DismissalNotice) => void;
}) {
  const title = useRef<HTMLHeadingElement>(null);
  const client = useQueryClient();
  // A rehire must never inherit the selection from a previous employment period.
  const [period, setPeriod] = useState("");
  const selected = places.find(place => place.period?.id === period);
  const save = useMutation({
    retry: false,
    mutationFn: async (place: Workplace) => {
      const path = employeeAPI({ version: "v2", id: place.enterpriseId }) + "/" + place.employeeId + "/dismissals";
      const periodId = place.period!.id;
      const storage = "neiroot-dismiss:" + tenant.subject + ":" + path + ":" + periodId;
      const key = sessionStorage.getItem(storage) ?? crypto.randomUUID();
      sessionStorage.setItem(storage, key);
      const result = await api<Operation>(path, {
        method: "POST", headers: { "Idempotency-Key": key }, body: JSON.stringify({ periodId }),
      });
      sessionStorage.removeItem(storage);
      return result;
    },
    onSuccess: async (result, place) => {
      const completed = result.state === "completed";
      const message = completed ? "Работа на предприятии «" + place.name + "» завершена."
        : result.state === "awaiting_reconciliation" ? "Рабочий доступ приостановлен. Увольнение ожидает сверки."
        : result.state === "awaiting_decision" ? "Требуется решение по увольнению. Рабочий доступ приостановлен."
        : "Увольнение не подтверждено. Проверьте состояние сотрудника.";
      onResult({ enterprise: place.enterpriseId, message, completed });
      if (completed && place.enterpriseId === tenant.id) {
        // The current assignments endpoints no longer exist for this employee.
        const key = [...workspaceAssignmentKey, tenant.subject, tenant.id, place.employeeId];
        await client.cancelQueries({ queryKey: key });
        await client.invalidateQueries({ queryKey: key, refetchType: "none" });
        await refreshEmployeeCards(client, tenant.id);
      } else {
        await refreshEmployeeAssignmentViews(client, ...new Set([tenant.id, place.enterpriseId]));
      }
      close();
    },
    onError: async error => {
      if (error instanceof APIError && [403, 404, 409].includes(error.status)) {
        setPeriod("");
        await client.invalidateQueries({ queryKey: ["employee", tenant.id] });
      }
    },
  });
  function close() {
    setPeriod("");
    save.reset();
    onClose();
  }
  return <Sheet open={open} onOpenChange={next => { if (!next && !save.isPending) close(); }}>
    <SheetContent initialFocus={title} showCloseButton={!save.isPending}
      className={employeeSheetContentClassName + " gap-0 overflow-hidden text-sm"}>
      <SheetHeader className="shrink-0 gap-0">
        <SheetTitle ref={title} tabIndex={-1} className="text-center leading-6 outline-none">Уволить сотрудника</SheetTitle>
        <SheetDescription className="mt-3 wrap-anywhere">{name}</SheetDescription>
      </SheetHeader>
      <ScrollArea className="min-h-0 flex-1">
        <div className="space-y-4 px-4 pb-4">
          <fieldset className="min-w-0">
            <legend className="mb-2 font-medium">Выберите предприятие</legend>
            <RadioGroup aria-label="Предприятие" value={period} disabled={save.isPending}
              onValueChange={value => { setPeriod(String(value)); save.reset(); }}>
              {places.map(place => <label key={place.period!.id}
                className="flex cursor-pointer items-center gap-3 rounded-lg border px-3 py-2 hover:bg-accent has-[[data-checked]]:border-primary has-[[data-checked]]:bg-accent">
                <RadioGroupItem value={place.period!.id} />
                <span className="min-w-0 wrap-anywhere">{place.name}</span>
              </label>)}
            </RadioGroup>
            {!places.length && <p className="text-muted-foreground">Нет доступных предприятий для увольнения.</p>}
          </fieldset>
          <div className="space-y-2 rounded-lg bg-muted p-3 wrap-anywhere">
            <h3 className="font-medium">Что изменится</h3>
            <p>Все назначения {selected ? "на предприятии «" + selected.name + "»" : "в выбранном предприятии"} завершатся. Рабочий доступ прекратится.</p>
            <p className="text-muted-foreground">Аккаунт, история и работа в других предприятиях сохранятся.</p>
          </div>
          <ErrorMessage error={save.error} />
        </div>
      </ScrollArea>
      <AssignmentFooter>
        <EmployeeCardButton variant="outline" disabled={save.isPending} onClick={close}>Отмена</EmployeeCardButton>
        <EmployeeCardButton disabled={!selected || save.isPending} onClick={() => selected && save.mutate(selected)}
          className="bg-destructive text-white hover:bg-destructive/90 focus-visible:ring-destructive/30">
          {save.isPending ? "Сохраняем…" : "Уволить"}
        </EmployeeCardButton>
      </AssignmentFooter>
    </SheetContent>
  </Sheet>;
}
