import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, APIError } from "@/shared/api/client";
import type { components } from "@/shared/api/schema.gen";
import { AlertDialog, AlertDialogContent, AlertDialogTitle, AlertDialogDescription } from "@/shared/ui/alert-dialog";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { RadioGroup, RadioGroupItem } from "@/shared/ui/radio-group";
import { Busy, ErrorMessage } from "@/shared/ui/components";
import { CatalogButton } from "./catalog-ui";

type Restore = components["schemas"]["WorkEnterpriseRestore"];
type Props = { name: string; close: () => void };

const options = [
  ["resume", "С прежними полномочиями", "Сотрудники сохранят свои роли и назначения."],
  ["basic", "С базовым доступом", "Сотрудники получат роль «Пользователь» без назначений. Вернуть роли и назначения можно только вручную."],
] as const;

export function EnterpriseRestoreDialog({ id, name, close, save }: Props & {
  id: string;
  save: (data: Restore, key: string) => Promise<unknown>;
}) {
  const title = useRef<HTMLHeadingElement>(null);
  const [mode, choose] = useState<Restore["mode"] | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<unknown>();
  const keys = useRef(new Map<string, string>());
  const preview = useQuery({
    queryKey: ["enterprise-restore-preview", id],
    queryFn: ({ signal }) => api<components["schemas"]["WorkPreview"]>(
      "/api/v2/enterprises/" + id + "/restore-preview", { method: "POST", signal }),
    retry: false, gcTime: 0, staleTime: Infinity,
  });
  const ready = !saving && !preview.isFetching && preview.isSuccess;
  async function restore() {
    if (!ready || !mode || !preview.data?.allowedActions.includes(mode)) return;
    const data = { mode, version: preview.data.version };
    const payload = JSON.stringify(data);
    const key = keys.current.get(payload) ?? crypto.randomUUID();
    keys.current.set(payload, key);
    setSaving(true);
    setError(undefined);
    try {
      await save(data, key);
      close();
    } catch (reason) {
      setError(reason);
      if (reason instanceof APIError && [403, 409].includes(reason.status)) {
        choose(null);
        await preview.refetch();
      }
    } finally {
      setSaving(false);
    }
  }
  return <Dialog open onOpenChange={open => { if (!open && !saving) close(); }}>
    <DialogContent initialFocus={title} showCloseButton={!saving} className="flex max-h-[92dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-lg">
      <DialogHeader className="px-4 pt-4 pb-3">
        <DialogTitle ref={title} tabIndex={-1} className="pr-6 leading-6 outline-none [overflow-wrap:anywhere]">Восстановить предприятие «{name}»</DialogTitle>
      </DialogHeader>
      <div className="min-h-0 overflow-y-auto px-4 pb-4">
        {preview.isPending ? <Busy /> : preview.isError ? <>
          <ErrorMessage error={preview.error} />
          <CatalogButton disabled={preview.isFetching} onClick={() => void preview.refetch()}>Повторить</CatalogButton>
        </> : <>
          <RadioGroup value={mode} onValueChange={value => choose(value as Restore["mode"])} aria-label="Полномочия сотрудников">
            {options.map(([value, label, description]) => <label key={value}
              className={"flex cursor-pointer gap-2.5 rounded-lg border px-3 py-2 transition-colors " +
                (mode === value ? "border-primary bg-accent" : "hover:bg-accent/70")}>
              <RadioGroupItem disabled={!ready || !preview.data.allowedActions.includes(value)} value={value} className="mt-0.5" aria-label={label} />
              <span className="min-w-0"><span className="block font-medium">{label}</span>
                <span className="mt-0.5 block text-[13px] leading-[1.4] text-muted-foreground">{description}</span></span>
            </label>)}
          </RadioGroup>
          <p className="mt-3 text-[13px] leading-[1.45] text-muted-foreground text-pretty">История работы сохранится. Уволенные сотрудники не получат доступ.</p>
          <ErrorMessage error={error} />
        </>}
      </div>
      <div className="grid grid-cols-2 gap-2 border-t px-4 py-3">
        <CatalogButton type="button" disabled={saving} onClick={close}>Отмена</CatalogButton>
        <CatalogButton type="button" className="primary" disabled={!ready || !mode || !preview.data?.allowedActions.includes(mode)} onClick={restore}>Восстановить</CatalogButton>
      </div>
    </DialogContent>
  </Dialog>;
}

export function CatalogArchiveDialog({ name, close, save, department = false }: Props & { department?: boolean; save: () => Promise<unknown> }) {
  const cancel = useRef<HTMLButtonElement>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<unknown>();
  async function archive() {
    setSaving(true);
    try {
      await save();
      close();
    } catch (reason) {
      setError(reason);
    } finally {
      setSaving(false);
    }
  }
  return <AlertDialog open onOpenChange={open => { if (!open && !saving) close(); }}>
    <AlertDialogContent className="text-center text-sm gap-3 max-h-[92dvh] overflow-y-auto data-[size=default]:max-w-[min(24rem,calc(100%-2rem))]" initialFocus={cancel}>
      <AlertDialogTitle className="[overflow-wrap:anywhere]">Архивировать {department ? "отдел" : "предприятие"} «{name}»?</AlertDialogTitle>
      <AlertDialogDescription className="text-foreground text-balance">{department
        ? "Отдел и подотделы исчезнут из рабочих списков. Назначения и связанные с ними права приостановятся."
        : "Рабочие данные будут доступны только вам в режиме просмотра."}</AlertDialogDescription>
      <p className="text-muted-foreground text-balance">{department
        ? "При восстановлении можно будет вернуть назначения или завершить их."
        : "Периоды работы и назначения сохранятся."}</p>
      <ErrorMessage error={error} />
      <div className={department ? "grid gap-2 sm:grid-cols-2" : "grid grid-cols-2 gap-2"}>
        <CatalogButton type="button" ref={cancel} disabled={saving} onClick={close}>Отмена</CatalogButton>
        <CatalogButton type="button" className="danger" disabled={saving} onClick={archive}>Архивировать</CatalogButton>
      </div>
    </AlertDialogContent>
  </AlertDialog>;
}
