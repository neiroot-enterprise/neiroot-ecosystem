import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Handshake, Mail } from "lucide-react";
import { api } from "@/shared/api/client";
import type { components } from "@/shared/api/schema.gen";
import { Button } from "@/shared/ui/button";
import { Card, CardContent } from "@/shared/ui/card";
import { ErrorMessage } from "@/shared/ui/components";
import { EmployeeCardButton, employeeRemoveButtonClassName, EmployeeRemoveIcon } from "./employee-card-ui";
import { EmployeeConfirmationSheet } from "./employee-confirmation-sheet";

type Invitation = components["schemas"]["PendingTeamInvitation"];

export function TeamInvitations({ subject }: { subject: string }) {
  const client = useQueryClient();
  const key = ["personal-ecosystem", subject, "invitations"];
  const [declining, setDeclining] = useState<Invitation | null>(null);
  const [message, setMessage] = useState("");
  const invitations = useQuery({
    queryKey: key,
    queryFn: () => api<Invitation[]>("/api/v2/me/invitations"),
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
    refetchInterval: ({ state }) => state.data?.length
      ? Math.min(60_000, ...state.data.map(item => Math.max(1000, Date.parse(item.expiresAt) - Date.now() + 100)))
      : false,
  });
  const decision = useMutation({
    mutationFn: ({ item, action }: { item: Invitation; action: "accept" | "decline" }) =>
      api(`/api/v2/enterprises/${item.enterpriseId}/invitations/${item.id}/${action}`, { method: "POST" }),
    onSuccess: (_, { item, action }) => {
      setDeclining(null);
      setMessage(action === "accept" ? `Приглашение принято. «${item.enterpriseName}» теперь в списке ваших предприятий.` : "Приглашение отклонено.");
      client.setQueryData<Invitation[]>(key, old => old?.filter(i => i.id !== item.id));
      if (action === "accept") void client.invalidateQueries({ queryKey: ["catalog", subject, "v2"] });
    },
    onSettled: () => client.invalidateQueries({ queryKey: ["personal-ecosystem", subject] }),
  });
  const items = invitations.data ?? [];
  const selected = items.find(item => item.id === declining?.id);
  const error = decision.error ?? invitations.error;
  const decide = (item: Invitation, action: "accept" | "decline") => {
    setMessage("");
    decision.mutate({ item, action });
  };
  return <>
    {message && <p role="status" className="max-w-xl rounded-lg bg-muted px-4 py-3 text-sm">{message}</p>}
    {error && !selected && <ErrorMessage error={error} />}
    {items.map(item => (
      <Card key={item.id} className="max-w-xl">
        <CardContent className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2 text-sm font-medium text-primary">
              <Mail className="size-[18px]" />Приглашение в команду
            </div>
            <h2 className="text-lg font-semibold wrap-anywhere">{item.enterpriseName}</h2>
            <p className="text-sm text-muted-foreground">Приглашение действует до{" "}
              <time dateTime={item.expiresAt}>{new Date(item.expiresAt).toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" })}</time>
            </p>
          </div>
          <div className="flex grow items-center justify-end gap-2 sm:grow-0">
            <Button size="sm" className="grow" disabled={decision.isPending} onClick={() => decide(item, "accept")}>
              <Handshake />Принять
            </Button>
            <EmployeeCardButton variant="outline" className={employeeRemoveButtonClassName + " size-8 rounded-lg"}
              aria-label="Отклонить приглашение" title="Отклонить приглашение" tooltipSide="bottom"
              disabled={decision.isPending} onClick={() => { decision.reset(); setDeclining(item); }}>
              <EmployeeRemoveIcon />
            </EmployeeCardButton>
          </div>
        </CardContent>
      </Card>
    ))}
    {selected && <EmployeeConfirmationSheet open onOpenChange={open => {
      if (!open) { setDeclining(null); decision.reset(); }
    }} title={`Отклонить приглашение от предприятия «${selected.enterpriseName}»?`}
      description="Если передумаете, понадобится новое приглашение."
      cancelLabel="Отмена" confirmLabel="Отклонить" confirmVariant="danger" pending={decision.isPending}
      onConfirm={() => decide(selected, "decline")}>
      {error && <ErrorMessage error={error} />}
    </EmployeeConfirmationSheet>}
  </>;
}
