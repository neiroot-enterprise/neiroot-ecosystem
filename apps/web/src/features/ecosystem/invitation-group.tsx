import { useState, type ReactNode } from "react";
import { useMutation } from "@tanstack/react-query";
import { TriangleAlert, Check, Clock3, RefreshCw } from "lucide-react";
import { api, APIError } from "@/shared/api/client";
import type { components } from "@/shared/api/schema.gen";
import { Alert, AlertDescription, AlertTitle } from "@/shared/ui/alert";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/shared/ui/card";
import { Checkbox } from "@/shared/ui/checkbox";
import { ErrorMessage, InvitationLink } from "@/shared/ui/components";
import { EmployeeCardButton, EmployeeRemoveIcon, assignmentPencilClassName, employeeRemoveButtonClassName } from "./employee-card-ui";
import { permissions } from "./work-permissions";
import { EmployeeConfirmationSheet } from "./employee-confirmation-sheet";

type Group = components["schemas"]["InvitationGroup"];
type Command = components["schemas"]["InvitationCommand"];
type Place = Group["places"][number];
const statuses: Record<string, [string,string]> = {
  accepted: ["Принято","bg-green-500/10 text-primary"],
  declined: ["Отклонено","bg-destructive/10 text-destructive"],
  expired: ["Срок истёк","bg-orange-500/10 text-orange-800 dark:text-orange-300"],
  revoked: ["Отменено","bg-muted text-muted-foreground"],
  pending: ["Ожидает ответа","bg-sky-500/10 text-sky-700 dark:text-sky-300"],
};

export function invitationChanged(error: unknown) {
  return error instanceof APIError && error.code === "invitation_changed";
}

const changeMessages: Record<string, [string, string]> = {
  revoked: ["Приглашение отменено", "При необходимости пригласите сотрудника повторно."],
  pending: ["Ссылка обновлена", "Используйте новую ссылку, указанную в карточке сотрудника."],
  accepted: ["Приглашение принято", "Сотрудник подключён к предприятию."],
  declined: ["Сотрудник отклонил приглашение", "При необходимости пригласите сотрудника повторно."],
  expired: ["Срок действия приглашения истёк", "При необходимости пригласите сотрудника повторно."],
};

export function InvitationChangedNotice({ state }: { state: string }) {
  const [title, description] = changeMessages[state] ?? ["Данные обновлены", "Проверьте статусы приглашений по предприятиям."];
  const accepted = state === "accepted";
  const Icon = accepted ? Check : TriangleAlert;
  return (
    <Alert role="status" className={accepted
      ? "border-0 bg-green-500/10 text-primary"
      : "border-0 bg-[#fff3e5] text-[#a34409] dark:bg-[#382718] dark:text-[#ffb875]"}>
      <Icon aria-hidden="true" />
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription className="text-inherit">{description}</AlertDescription>
    </Alert>
  );
}

function groupChange(previous: Group, current: Group) {
  const states = new Map(previous.places.map(place => [place.enterpriseId, place.state]));
  const changed = current.places.filter(place => states.get(place.enterpriseId) !== place.state);
  if (changed.length && changed.every(place => place.state === changed[0].state)) return changed[0].state;
  if (current.invitationUrl && current.invitationUrl !== previous.invitationUrl) return "pending";
  return "mixed";
}

function InvitationStatus({state}: Pick<Place, "state">) {
  const [label, color] = statuses[state] ?? statuses.revoked;
  return <span className={"shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium " + color}>{label}</span>;
}

export function InvitationGroupError({ error }: { error: unknown }) {
  if (!(error instanceof APIError && error.status === 403 && error.code === "hire_forbidden")) {
    return <ErrorMessage error={error} />;
  }
  return (
    <Card id="employee-connection" role="region" aria-labelledby="employee-connection-title" className="gap-2">
      <CardHeader>
        <CardTitle><h2 id="employee-connection-title">Подключение сотрудника</h2></CardTitle>
      </CardHeader>
      <CardContent>
        <Alert role="status" className="border-0 bg-[#fff3e5] text-[#a34409] dark:bg-[#382718] dark:text-[#ffb875]">
          <TriangleAlert aria-hidden="true" />
          <AlertTitle>Управление приглашением недоступно</AlertTitle>
          <AlertDescription className="text-inherit">
            Для управления общей ссылкой необходимо право «{permissions.hire}» в каждом из выбранных предприятий.
          </AlertDescription>
        </Alert>
      </CardContent>
    </Card>
  );
}

export function InvitationGroupCard({group, path, copy, corrected, refresh, copyError}:{
  copyError: boolean; group: Group; path: string; copy: ReactNode; corrected: boolean; refresh: () => Promise<void>;
}) {
  const [dialog, setDialog] = useState<{previous:Group; command:Command; choices:Place[]; key:string}>();
  const mutation = useMutation({
    mutationFn: ({command,key}:NonNullable<typeof dialog>) => api<Group>(path,{
      method:"POST",headers:{"Idempotency-Key":key},body:JSON.stringify(command),
    }),
    onSuccess: () => setDialog(undefined),
    onSettled: async (_, error) => {
      await refresh();
      if (invitationChanged(error)) setDialog(undefined);
    },
  });
  const pending = group.places.filter(p=>p.state==="pending");
  const expired = group.places.filter(p=>p.state==="expired");
  const repeatable = [...expired, ...group.places.filter(p=>p.state==="declined" || p.state==="revoked")];
  const renewed = mutation.data?.invitationUrl===group.invitationUrl && mutation.variables?.command.action==="renew";
  const open = (action:Command["action"], choices:Place[]) => {
    mutation.reset();
    const selected = action === "repeat" ? expired : choices;
    setDialog({previous:group,choices,key:crypto.randomUUID(),command:{action,version:group.version!,enterpriseIds:selected.map(p=>p.enterpriseId)}});
  };
  const cancel = (label:string,places:Place[]) => <EmployeeCardButton type="button" className={employeeRemoveButtonClassName}
    variant="ghost" title={label} aria-label={label} tooltipSide="bottom" onClick={()=>open("cancel",places)}><EmployeeRemoveIcon/></EmployeeCardButton>;
  const action=dialog?.command.action;
  const again=action==="repeat";
  const renew=action==="renew";
  const targets=dialog?.choices.map(p=>"«"+p.name+"»").join(", ");
  const count=expired.length;
  const showExpiry = !pending.length && count > 0;
  const change = invitationChanged(mutation.error) && mutation.variables && groupChange(mutation.variables.previous, group);
  const noun=({one:"приглашение",few:"приглашения",many:"приглашений"} as Record<string,string>)[new Intl.PluralRules("ru").select(count)];
  return <Card id="employee-connection" role="region" aria-labelledby="employee-connection-title" tabIndex={-1} className="scroll-mt-3 gap-2 outline-none">
    <CardHeader>
      <CardTitle><h2 id="employee-connection-title">Подключение сотрудника</h2></CardTitle>
      {group.invitationUrl && <CardAction className="row-span-1 flex h-0 items-center self-center gap-px">
        {copy}
        <EmployeeCardButton type="button" variant="ghost" className={assignmentPencilClassName+" px-0"}
          title="Обновить ссылку" aria-label="Обновить ссылку" tooltipSide="bottom" onClick={()=>open("renew",pending)}><RefreshCw/></EmployeeCardButton>
        {cancel("Отменить все приглашения без ответа",pending)}
      </CardAction>}
    </CardHeader>
    <CardContent className="space-y-2">
      {change && !showExpiry && <InvitationChangedNotice state={change} />}
      {group.invitationUrl && <>
        <InvitationLink url={group.invitationUrl} expiresAt={group.expiresAt} variant="inline" hideActions />
        {copyError && <p className="text-sm text-destructive" role="alert">Выделите и скопируйте ссылку вручную.</p>}
        {!invitationChanged(mutation.error) && (renewed||corrected) && <Alert role="status" className="border-0 bg-[#fff3e5] text-[#a34409] dark:bg-[#382718] dark:text-[#ffb875]">
          <Check/><AlertTitle>Ссылка обновлена</AlertTitle>
          <AlertDescription>Прежняя ссылка недействительна. Отправьте сотруднику новую ссылку.</AlertDescription>
        </Alert>}
      </>}
      {showExpiry && <Alert role="status" className="border-0 bg-[#fff3e5] text-[#a34409] dark:bg-[#382718] dark:text-[#ffb875]">
        <Clock3/><AlertTitle>Срок действия приглашения истёк {new Date(Math.max(...expired.map(p=>Date.parse(p.expiresAt)))).toLocaleString("ru-RU")}</AlertTitle>
        <AlertDescription className="text-inherit">Без ответа {count} {noun}. Пригласите сотрудника повторно.</AlertDescription>
      </Alert>}
      <div className="divide-y">{group.places.map(place=>{
        return <div key={place.enterpriseId} className="flex flex-wrap items-center gap-2 py-2 text-sm">
          <span className="mr-auto font-medium wrap-anywhere">{place.name}</span>
          <InvitationStatus state={place.state}/>
          {place.state==="pending" && group.expiresAt && Math.abs(Date.parse(place.expiresAt)-Date.parse(group.expiresAt))>1000 &&
            <span className="text-xs text-muted-foreground">до {new Date(place.expiresAt).toLocaleString("ru-RU")}</span>}
          {pending.length>0 && <div className="w-7">{place.state==="pending" && cancel("Отменить приглашение в «"+place.name+"»",[place])}</div>}
        </div>;
      })}</div>
      {repeatable.length>0 && <div className="flex justify-end"><EmployeeCardButton onClick={()=>open("repeat",repeatable)}>Пригласить повторно</EmployeeCardButton></div>}
    </CardContent>
    {dialog && <EmployeeConfirmationSheet open wide={again} onOpenChange={v=>{if(!v)setDialog(undefined)}}
      title={again?"Пригласить повторно?":renew?"Обновить ссылку приглашения?":"Отменить приглашение?"}
      description={again?"Выберите предприятия. Новая ссылка будет действовать 7 дней."+(pending.length?" Прежняя ссылка перестанет действовать.":""):
        renew?"Прежняя ссылка перестанет действовать. Отправьте сотруднику новую ссылку. Она будет действовать 7 дней.":
        "Приглашение будет отменено для "+targets+". Уже предоставленный доступ сохранится."}
      cancelLabel={action==="cancel"?"Оставить":"Отмена"} confirmLabel={again?"Пригласить повторно":renew?"Обновить":"Отменить"}
      confirmVariant={again?undefined:"danger"} pending={mutation.isPending} confirmDisabled={!dialog.command.enterpriseIds.length}
      onConfirm={()=>mutation.mutate(dialog)}>
      {again && <div className="divide-y">{dialog.choices.map(p=><label key={p.enterpriseId} className="flex items-center gap-2 py-2 text-sm">
        <Checkbox checked={dialog.command.enterpriseIds.includes(p.enterpriseId)} disabled={mutation.isPending}
          onCheckedChange={v=>setDialog({...dialog,command:{...dialog.command,enterpriseIds:v?[...dialog.command.enterpriseIds,p.enterpriseId]:dialog.command.enterpriseIds.filter(id=>id!==p.enterpriseId)}})}/>
        <span className="mr-auto min-w-0 wrap-anywhere">{p.name}</span>
        <InvitationStatus state={p.state}/>
      </label>)}</div>}
      <ErrorMessage error={mutation.error}/>
    </EmployeeConfirmationSheet>}
  </Card>;
}
