import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Bell, BriefcaseBusiness, ChevronRight, CirclePause, CirclePlay, UserPlus } from "lucide-react";
import { api } from "@/shared/api/client";
import type { components } from "@/shared/api/schema.gen";
import { Button, buttonVariants } from "@/shared/ui/button";
import { Busy, ErrorMessage } from "@/shared/ui/components";
import { EmployeeTooltip } from "@/features/ecosystem/employee-tooltip";
import { NotificationReview } from "@/features/ecosystem/dismissal-review";
import { cn } from "@/shared/lib/utils";
import { notificationsPath } from "./account-pages";

type Feed = components["schemas"]["WorkNotifications"];
type Event = components["schemas"]["WorkNotification"];
const endpoint = "/api/v2/me/notifications";
const key = (subject: string) => ["work-notifications", subject] as const;

function useFeed(subject: string) {
  return useQuery({
    queryKey: key(subject),
    queryFn: ({ signal }) => api<Feed>(endpoint, { signal }),
    staleTime: 5_000,
    refetchInterval: 30_000,
    retry: false,
  });
}

export function NotificationBell({ subject }: { subject: string }) {
  const { data: feed, error } = useFeed(subject);
  const data = error ? undefined : feed;
  const pending = data?.requests.length ?? 0;
  const unread = data?.history.filter(item => item.unread).length ?? 0;
  const count = pending || unread;
  const label = [pending && "Ожидают решения — " + pending, unread && "Непрочитанные — " + unread,
    error ? "Не удалось обновить уведомления" : data?.partial && "Часть предприятий недоступна"].filter(Boolean).join(" · ") || "Уведомления";
  const size = count > 999 ? "left-[13px] w-[27px]" : count > 99 ? "left-4 w-6" : count > 9 ? "left-[18px] w-5" : "left-[18px] w-[15px]";
  return <EmployeeTooltip label={label} side="bottom">
    <Link to={notificationsPath} aria-label="Уведомления" aria-description={label}
      className={cn(buttonVariants({ variant: "ghost", size: "icon" }), "relative h-8 w-11 justify-start pt-1 pl-1.5 after:absolute after:-inset-y-1 after:inset-x-0")}>
      <Bell className="size-[21px]" aria-hidden="true" />
      {count > 0 && <span aria-hidden="true" data-notification-count={pending ? "pending" : "unread"}
        className={cn("pointer-events-none absolute top-1 grid h-[15px] place-items-center rounded-full text-[10px] leading-[15px] font-semibold text-white", size,
          pending ? "bg-[#bd5306]" : "bg-[#138345]")}
        style={{ boxShadow: "0 0 0 1px var(--sidebar)" + (pending && unread ? ", 3px -3px 0 #138345" : "") }}>
        {count > 999 ? "999+" : count}
      </span>}
    </Link>
  </EmployeeTooltip>;
}

const timeFormat = new Intl.DateTimeFormat("ru-RU", { hour: "2-digit", minute: "2-digit" });
function EventTime({ item }: { item: Event }) {
  const date = new Date(item.occurredAt);
  const day = new Date();
  const today = day.toDateString();
  day.setDate(day.getDate() - 1);
  const label = date.toDateString() === today ? "Сегодня" : date.toDateString() === day.toDateString() ? "Вчера" : date.toLocaleDateString("ru-RU");
  return <time dateTime={item.occurredAt} className="shrink-0">{label}, {timeFormat.format(date)}</time>;
}

function describe(item: Event) {
  const own = !item.employeeId;
  switch (item.kind) {
    case "suspended": return { icon: CirclePause, title: "Рабочий доступ приостановлен",
      text: own ? "За разъяснениями обратитесь к представителю предприятия «" + item.enterpriseName + "»." : item.employeeName };
    case "resumed": return { icon: CirclePlay, title: "Рабочий доступ возобновлён",
      text: own ? "Доступны действия в пределах ваших текущих полномочий." : item.employeeName };
    case "rehired": return { icon: UserPlus, title: own ? "Вы снова работаете в «" + item.enterpriseName + "»" : "Сотрудник принят повторно",
      text: own ? "Предыдущий период сохранён в истории работы." : item.employeeName + " · Начался новый период работы." };
    case "cancelled": return { icon: BriefcaseBusiness, title: "Запрос на увольнение отменён", text: item.employeeName + " · Ограничение по запросу снято." };
    default: return { icon: BriefcaseBusiness, title: own ? "Работа завершена" : "Увольнение подтверждено",
      text: own ? "История работы сохранена." : item.employeeName + " · Период работы завершён." };
  }
}

function HistoryItem({ item }: { item: Event }) {
  const { icon: Icon, title, text } = describe(item);
  return <li className="flex items-start gap-2.5 px-3 py-2.5 sm:px-4">
    <span className={cn("grid size-8 shrink-0 place-items-center rounded-lg", item.kind === "suspended"
      ? "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300"
      : item.kind === "dismissed" ? "bg-muted text-muted-foreground" : "bg-accent text-primary")}>
      <Icon aria-hidden="true" className="size-4" />
    </span>
    <div className="min-w-0 flex-1 space-y-0.5 wrap-anywhere">
      <div className="flex flex-wrap justify-between gap-x-2 text-xs text-muted-foreground">
        <span>{item.enterpriseName}</span><EventTime item={item} />
      </div>
      <h3 className="font-semibold">{item.unread && <span className="mr-1.5 inline-block size-1.5 rounded-full bg-primary align-middle"><span className="sr-only">Не прочитано. </span></span>}{title}</h3>
      <p className="text-[13px] leading-[18px] text-muted-foreground">{text}</p>
    </div>
  </li>;
}

export function WorkNotifications({ subject }: { subject: string }) {
  const query = useFeed(subject);
  const client = useQueryClient();
  const [selected, setSelected] = useState<Event>();
  const [message, setMessage] = useState("");
  const [limit, setLimit] = useState(30);
  const read = useMutation({
    mutationFn: (input: components["schemas"]["ReadWorkNotifications"]) =>
      api<Feed>(endpoint + "/read", { method: "POST", body: JSON.stringify(input) }),
    onSuccess: async data => {
      await client.cancelQueries({ queryKey: key(subject) });
      client.setQueryData(key(subject), data);
    },
  });
  const data = query.error ? undefined : query.data;
  const { history = [], requests = [], partial } = data ?? {};
  const ids = history.filter(item => item.unread).map(item => item.id);
  return <section className="mx-auto min-w-0 max-w-[700px] space-y-4 text-sm">
    <div>
      <h1 className="text-2xl font-semibold tracking-tight md:text-3xl">Уведомления</h1>
      <p className="mt-1 text-muted-foreground">События, связанные с вашей учётной записью</p>
    </div>
    {selected && <NotificationReview key={selected.id} item={selected} subject={subject}
      onClose={() => { setSelected(undefined); void query.refetch(); }}
      onResult={result => setMessage(result.message)} />}
    {message && <p role="status">{message}</p>}
    {query.isPending && <Busy />}
    <ErrorMessage error={query.error || read.error} />
    {(query.error || partial) && <div className="flex flex-wrap items-center gap-2">
      {partial && <p>Часть предприятий временно недоступна.</p>}
      <Button variant="outline" disabled={query.isFetching} onClick={() => void query.refetch()}>Повторить</Button>
    </div>}
    {requests.length > 0 && <section className="space-y-2">
      <h2 className="text-base font-semibold">Ожидают решения</h2>
      <ul className="divide-y divide-amber-900/10 rounded-xl bg-amber-50 text-amber-900 dark:divide-amber-100/15 dark:bg-amber-950/60 dark:text-amber-200">
        {requests.map(item => <li key={item.id} className="space-y-0.5 px-3 py-2.5 wrap-anywhere sm:px-4">
          <div className="flex flex-wrap justify-between gap-x-2 text-xs"><span>{item.enterpriseName}</span><EventTime item={item} /></div>
          <h3 className="font-semibold">Требуется решение по увольнению</h3>
          <p className="text-[13px] leading-[18px]">{item.employeeName} · Рабочий доступ приостановлен до принятия решения.</p>
          <button type="button" className="inline-flex cursor-pointer items-center gap-1 rounded-xs py-0.5 font-medium underline underline-offset-4 hover:text-orange-700 hover:[-webkit-text-stroke:0.3px] focus-visible:outline-2 dark:hover:text-orange-300"
            onClick={() => { setMessage(""); setSelected(item); }}>
            Рассмотреть запрос<ChevronRight className="size-4" aria-hidden="true" />
          </button>
        </li>)}
      </ul>
    </section>}
    {data && <section className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-x-3">
        <h2 className="text-base font-semibold">История уведомлений</h2>
        {!!ids.length && <Button variant="link" className="h-7 px-0 text-[13px]" disabled={read.isPending}
          onClick={() => read.mutate({ ids })}>Отметить все как прочитанные</Button>}
      </div>
      {history.length ? <ul className="divide-y rounded-xl border bg-card">{history.slice(0, limit).map(item => <HistoryItem key={item.id} item={item} />)}</ul>
        : !partial && <p className="rounded-xl border bg-card p-4 text-muted-foreground">Уведомлений пока нет.</p>}
      {history.length > limit && <Button variant="outline" onClick={() => setLimit(limit + 30)}>Показать ещё</Button>}
    </section>}
  </section>;
}
