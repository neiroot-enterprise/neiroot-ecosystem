import { useLocation } from "react-router-dom";
import { useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import { api, APIError } from "@/shared/api/client";
import type { components } from "@/shared/api/schema.gen";
import { ErrorMessage } from "@/shared/ui/components";
import { RadioGroup, RadioGroupItem } from "@/shared/ui/radio-group";
import { ScrollArea } from "@/shared/ui/scroll-area";
import { Sheet, SheetContent, SheetHeader, SheetDescription, SheetTitle } from "@/shared/ui/sheet";
import { AssignmentFooter, EmployeeCardButton, employeeSheetContentClassName } from "./employee-card-ui";
import { refreshDismissal, type EmploymentNotice } from "./employee-dismissal";
import type { EmployeeScope } from "./employee-scope";
import type { Workplace } from "./workplace-role";

type Decision = "cancel" | "confirm";
type Operation = components["schemas"]["WorkOperation"];

export function DismissalReview({ tenant, place, name, request, onResult }: {
  tenant: EmployeeScope;
  place: Workplace;
  name: string;
  request: Operation;
  onResult: (result: EmploymentNotice) => void;
}) {
  const title = useRef<HTMLHeadingElement>(null);
  const client = useQueryClient();
  const { state } = useLocation();
  const [open, setOpen] = useState(() => request.state === "awaiting_decision" && request.allowedActions.length > 0 &&
    state?.reviewNotification === place.enterpriseId + ":" + request.operationId + ":decision");
  const [decision, setDecision] = useState<Decision>();
  const ready = request.state === "awaiting_decision";
  const manual = place.allowedActions?.includes("resumeAccess");
  const save = useMutation({
    retry: false,
    mutationFn: async (action: Decision) => {
      const path = "/api/v2/enterprises/" + place.enterpriseId + "/employee-operations/" + request.operationId + "/" + action;
      const storage = "neiroot-review:" + tenant.subject + ":" + path + ":" + request.version;
      const key = sessionStorage.getItem(storage) ?? crypto.randomUUID();
      sessionStorage.setItem(storage, key);
      const input: components["schemas"]["WorkDecision"] = { version: request.version };
      const result = await api<Operation>(path, {
        method: "POST", headers: { "Idempotency-Key": key }, body: JSON.stringify(input),
      });
      if (result.operationId !== request.operationId || result.state !== (action === "confirm" ? "completed" : "cancelled")) {
        throw new Error("Решение не подтверждено. Обновите карточку сотрудника.");
      }
      sessionStorage.removeItem(storage);
      return result;
    },
    onSuccess: async result => {
      const completed = result.state === "completed";
      const message = completed ? "Работа на предприятии «" + place.name + "» завершена."
        : "Запрос на увольнение в «" + place.name + "» отменён. Снято только ограничение по этому запросу.";
      onResult({ kind: "dismissal", enterprise: place.enterpriseId, message, completed });
      await refreshDismissal(client, tenant, place, completed);
      setOpen(false);
    },
    onError: async error => {
      if (error instanceof APIError && [403, 404, 409].includes(error.status)) {
        setDecision(undefined);
        onResult({ kind: "dismissal", enterprise: place.enterpriseId, message: error.message, completed: false });
        await client.invalidateQueries({ queryKey: ["employee", tenant.id] });
      }
    },
  });
  return <>
    <div className="my-2 space-y-1 rounded-lg bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/60 dark:text-amber-200">
      <p className="font-semibold">{ready ? "Требуется решение по увольнению" : "Ожидаем результат перевода"}</p>
      <p>{ready ? "Рабочий доступ приостановлен до принятия решения." : "Рабочий доступ приостановлен. Период работы и назначения сохраняются."}</p>
      {manual && <p>Действует и ручная приостановка.</p>}
      {ready && request.allowedActions.length > 0 && <button type="button"
        className="inline-flex cursor-pointer items-center gap-1 rounded-xs py-1 font-medium underline underline-offset-4 hover:text-orange-700 hover:[-webkit-text-stroke:0.3px] hover:[&_svg]:stroke-[2.4] focus-visible:outline-2 focus-visible:outline-offset-2 dark:hover:text-orange-300"
        onClick={() => { setDecision(undefined); save.reset(); setOpen(true); }}>
        Рассмотреть запрос<ChevronRight className="size-4" />
      </button>}
    </div>
    <Sheet open={open} onOpenChange={value => { if (!save.isPending) setOpen(value); }}>
      <SheetContent initialFocus={title} showCloseButton={!save.isPending}
        className={employeeSheetContentClassName + " gap-0 overflow-hidden text-sm"}>
        <SheetHeader className="shrink-0 gap-0">
          <SheetTitle ref={title} tabIndex={-1} className="text-center leading-6 outline-none">Запрос на увольнение</SheetTitle>
          <SheetDescription className="mt-3 wrap-anywhere"><strong className="block font-medium text-foreground">{name}</strong>{place.name}</SheetDescription>
        </SheetHeader>
        <ScrollArea className="min-h-0 flex-1">
          <div className="space-y-4 px-4 pb-4">
            <p className="rounded-lg bg-amber-50 p-3 text-amber-900 dark:bg-amber-950/60 dark:text-amber-200">
              У сотрудника, оформившего запрос, больше нет полномочий на увольнение. Рабочий доступ приостановлен до принятия решения.
            </p>
            <fieldset className="min-w-0">
              <legend className="mb-2 font-medium">Как поступить с запросом?</legend>
              <RadioGroup aria-label="Решение по увольнению" value={decision ?? ""} disabled={save.isPending}
                onValueChange={value => { if (value === "cancel" || value === "confirm") { setDecision(value); save.reset(); } }}>
                {(["cancel", "confirm"] as const).filter(action => request.allowedActions.includes(action)).map(action =>
                  <label key={action} className="flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-2 hover:bg-accent has-[[data-checked]]:border-primary has-[[data-checked]]:bg-accent">
                    <RadioGroupItem value={action} className="mt-0.5" />
                    <span className="min-w-0 wrap-anywhere">
                      <span className="block font-medium">{action === "cancel" ? "Отменить запрос на увольнение" : "Подтвердить увольнение"}</span>
                      <span className="mt-1 block text-muted-foreground">{action === "confirm"
                        ? "Работа на предприятии «" + place.name + "» завершится. Все назначения и связанный с ними доступ прекратятся."
                        : manual ? "Период работы продолжится. Ручная приостановка доступа сохранится."
                        : "Период работы продолжится. Снимется только это ограничение. Доступ будет зависеть от действующих прав."}</span>
                    </span>
                  </label>)}
              </RadioGroup>
            </fieldset>
            <p className="text-muted-foreground">В обоих случаях история сохранится. Завершённый перевод останется в силе.</p>
            <ErrorMessage error={save.error} />
          </div>
        </ScrollArea>
        <AssignmentFooter>
          <EmployeeCardButton variant="outline" disabled={save.isPending} onClick={() => setOpen(false)}>Закрыть</EmployeeCardButton>
          <EmployeeCardButton disabled={!decision || save.isPending} onClick={() => decision && save.mutate(decision)}
            className={decision === "confirm" ? "bg-destructive text-white hover:bg-destructive/90 focus-visible:ring-destructive/30" : undefined}>
            {save.isPending ? "Сохраняем…" : decision === "confirm" ? "Уволить" : decision === "cancel" ? "Отменить запрос" : "Сохранить"}
          </EmployeeCardButton>
        </AssignmentFooter>
      </SheetContent>
    </Sheet>
  </>;
}
