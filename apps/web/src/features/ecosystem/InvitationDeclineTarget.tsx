import { useQuery } from "@tanstack/react-query";
import { Link, Navigate } from "react-router-dom";
import { api } from "@/shared/api/client";
import type { components } from "@/shared/api/schema.gen";
import { Busy, ErrorMessage } from "@/shared/ui/components";
import { enterpriseEmployeesPage } from "./employee-scope";

type Event = components["schemas"]["InvitationDeclineEvent"];
const prefix = "/account/notifications/invitation-declined";
const uuid = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
export const declineEventRoute = new RegExp(`^${prefix}/(${uuid})/(${uuid})$`);

// The notification consumer only needs the enterprise and event identifiers.
export function invitationDeclinePath(event: Pick<Event, "enterpriseId" | "id">) {
  return `${prefix}/${event.enterpriseId}/${event.id}`;
}

export function InvitationDeclineTarget({ enterpriseId, id, subject }: Pick<Event, "enterpriseId" | "id"> & { subject: string }) {
  const target = useQuery({
    queryKey: ["invitation-decline", subject, enterpriseId, id],
    queryFn: ({ signal }) => api<Event>(`/api/v2/enterprises/${enterpriseId}/invitation-declines/${id}`, { signal }),
    retry: false,
    gcTime: 0,
    refetchOnMount: "always",
  });
  if (target.isFetching || target.isPending) return <Busy text="Открываем карточку сотрудника…" />;
  if (target.isError) return (
    <div className="max-w-xl space-y-3">
      <ErrorMessage error={target.error} />
      <Link className="text-sm font-medium text-primary" to="/ecosystem/structure">К структуре экосистемы</Link>
    </div>
  );
  return <Navigate replace to={`${enterpriseEmployeesPage(enterpriseId)}/${target.data.employeeId}`} />;
}
