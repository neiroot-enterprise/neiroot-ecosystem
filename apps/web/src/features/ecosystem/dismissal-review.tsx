import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import { api, APIError } from "@/shared/api/client";
import type { components } from "@/shared/api/schema.gen";
import { Busy, ErrorMessage } from "@/shared/ui/components";
import { RadioGroup, RadioGroupItem } from "@/shared/ui/radio-group";
import { ScrollArea } from "@/shared/ui/scroll-area";
import { Sheet, SheetContent, SheetHeader, SheetDescription, SheetTitle } from "@/shared/ui/sheet";
import { AssignmentFooter, EmployeeCardButton, employeeSheetContentClassName } from "./employee-card-ui";
import { refreshDismissal, type EmploymentNotice } from "./employee-dismissal";
import { employeeAPI, type EmployeeScope } from "./employee-scope";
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
  const [open, setOpen] = useState(false);
  const ready = request.state === "awaiting_decision";
  const manual = place.allowedActions?.includes("resumeAccess");
  return <>
    <div className="my-2 space-y-1 rounded-lg bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/60 dark:text-amber-200">
      <p className="font-semibold">{ready ? "Требуется решение по увольнению" : "Ожидаем результат перевода"}</p>
      <p>{ready ? "Рабочий доступ приостановлен до принятия решения." : "Рабочий доступ приостановлен. Период работы и назначения сохраняются."}</p>
      {manual && <p>Действует и ручная приостановка.</p>}
      {ready && request.allowedActions.length > 0 && <button type="button"
        className="inline-flex cursor-pointer items-center gap-1 rounded-xs py-1 font-medium underline underline-offset-4 hover:text-orange-700 hover:[-webkit-text-stroke:0.3px] hover:[&_svg]:stroke-[2.4] focus-visible:outline-2 focus-visible:outline-offset-2 dark:hover:text-orange-300"
        onClick={() => setOpen(true)}>
        Рассмотреть запрос<ChevronRight className="size-4" />
      </button>}
    </div>
    {open && <DismissalSheet tenant={tenant} place={place} request={request} name={name}
      enterpriseName={place.name} onResult={onResult} onClose={() => setOpen(false)} />}
  </>;
}

type Notification = components["schemas"]["WorkNotification"];
type SheetProps = {
  tenant: Pick<EmployeeScope, "id" | "subject">;
  name: string;
  enterpriseName: string;
  place?: Workplace;
  request?: Operation;
  loading?: boolean;
  error?: unknown;
  onClose: () => void;
  onResult: (result: EmploymentNotice) => void;
};

export function NotificationReview({ item, subject, onClose, onResult }: {
  item: Notification;
  subject: string;
  onClose: () => void;
  onResult: SheetProps["onResult"];
}) {
  const tenant = { id: item.enterpriseId, subject, version: "v2" as const };
  const query = useQuery({
    queryKey: ["notification-review", subject, item.id],
    queryFn: async ({ signal }) => {
      const card = await api<{ places: Workplace[] }>(employeeAPI(tenant) + "/" + item.employeeId, { signal });
      const place = card.places.find(p => p.enterpriseId === item.enterpriseId && p.employeeId === item.employeeId);
      const request = place?.dismissalRequest;
      if (!request || request.state !== "awaiting_decision" || !request.allowedActions.length ||
        item.id !== item.enterpriseId + ":" + request.operationId + ":decision") {
        throw new Error("Запрос уже рассмотрен или недоступен.");
      }
      return place;
    },
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  return <DismissalSheet tenant={tenant} name={item.employeeName ?? ""} enterpriseName={item.enterpriseName}
    place={query.data} request={query.data?.dismissalRequest} loading={query.isPending} error={query.error}
    onClose={onClose} onResult={onResult} />;
}

function DismissalSheet({ tenant, place, request, name, enterpriseName, onResult, onClose, loading, error }: SheetProps) {
  const title = useRef<HTMLHeadingElement>(null);
  const client = useQueryClient();
  const [decision, setDecision] = useState<Decision>();
  const manual = place?.allowedActions?.includes("resumeAccess");
  const save = useMutation({
    retry: false,
    mutationFn: async (action: Decision) => {
      if (!place || !request || !request.allowedActions.includes(action)) throw new Error("Запрос недоступен.");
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
      if (!place) return;
      const completed = result.state === "completed";
      const message = completed ? "Работа на предприятии «" + place.name + "» завершена."
        : "Запрос на увольнение в «" + place.name + "» отменён. Снято только ограничение по этому запросу.";
      onResult({ kind: "dismissal", enterprise: place.enterpriseId, message, completed });
      await refreshDismissal(client, tenant, place, completed);
      onClose();
    },
    onError: async error => {
      if (error instanceof APIError && [403, 404, 409].includes(error.status)) {
        setDecision(undefined);
        onResult({ kind: "dismissal", enterprise: tenant.id, message: error.message, completed: false });
        await Promise.all([client.invalidateQueries({ queryKey: ["employee", tenant.id] }),
          client.invalidateQueries({ queryKey: ["work-notifications", tenant.subject] })]);
        onClose();
      }
    },
  });
  return <Sheet open onOpenChange={value => { if (!value && !save.isPending) onClose(); }}>
      <SheetContent initialFocus={title} showCloseButton={!save.isPending}
        className={employeeSheetContentClassName + " gap-0 overflow-hidden text-sm"}>
        <SheetHeader className="shrink-0 gap-0">
          <SheetTitle ref={title} tabIndex={-1} className="text-center leading-6 outline-none">Запрос на увольнение</SheetTitle>
          <SheetDescription className="mt-3 wrap-anywhere"><strong className="block font-medium text-foreground">{name}</strong>{enterpriseName}</SheetDescription>
        </SheetHeader>
        {loading ? <Busy /> : error || !place || !request ? (
          <div className="px-4"><ErrorMessage error={error} /></div>
        ) : <>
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
          <EmployeeCardButton variant="outline" disabled={save.isPending} onClick={onClose}>Закрыть</EmployeeCardButton>
          <EmployeeCardButton disabled={!decision || save.isPending} onClick={() => decision && save.mutate(decision)}
            className={decision === "confirm" ? "bg-destructive text-white hover:bg-destructive/90 focus-visible:ring-destructive/30" : undefined}>
            {save.isPending ? "Сохраняем…" : decision === "confirm" ? "Уволить" : decision === "cancel" ? "Отменить запрос" : "Сохранить"}
          </EmployeeCardButton>
        </AssignmentFooter>
        </>}
      </SheetContent>
    </Sheet>;
}
