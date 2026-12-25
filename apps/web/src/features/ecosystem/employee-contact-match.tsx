import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "@/shared/api/client";
import type { components } from "@/shared/api/schema.gen";
import { isCompletePhone, normalizePhone } from "@/shared/lib/phone";
import { TriangleAlert } from "lucide-react";

import { employeeAPI, enterpriseEmployeesPage, type EmployeeScope } from "./employee-scope";

type Match = components["schemas"]["WorkMatch"];

export function useEmployeeContactMatch(tenant: EmployeeScope, selected: string[], phone: string, email: string, enabled: boolean) {
  const number = normalizePhone(phone);
  const address = email.trim();
  const body = JSON.stringify({
    phone: isCompletePhone(number) ? number : undefined,
    email: /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(address) ? address : undefined,
  });
  const path = employeeAPI(tenant) + "/contact-matches";
  const [result, setResult] = useState<{ path: string; body: string; match?: Match }>();
  useEffect(() => {
    setResult(undefined);
    if (!enabled || body === "{}") return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const match = await api<Match>(path, { method: "POST", signal: controller.signal, body });
        if (!controller.signal.aborted) setResult({ path, body, match });
      } catch {
        if (!controller.signal.aborted) setResult({ path, body });
      }
    }, 350);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [body, path, enabled]);

  if (!enabled || result?.body !== body || result.path !== path) return {};
  const match = result.match;
  if (!match) return { general: <p role="status" className="text-sm text-muted-foreground">Не удалось проверить совпадения контактов.</p> };
  if (match.state === "ambiguous") return { general: <ContactWarning>Контактные данные совпадают с данными других сотрудников.</ContactWarning> };
  const card = match.card;
  if (match.state !== "single" || !card || !match.allowedActions?.includes("open")) return {};
  const conflicts = match.conflictingEnterpriseIds?.filter(id => selected.includes(id)) ?? [];
  const place = card.places.find(item => conflicts.includes(item.enterpriseId)) ??
    card.places.find(item => item.enterpriseId === card.cardEnterpriseId && item.employeeId === card.cardEmployeeId);
  if (!place) return {};
  const hasPhone = match.basis?.includes("phone");
  const hasEmail = match.basis?.includes("email");
  const label = hasPhone && hasEmail ? "Телефон и email уже указаны" : hasPhone ? "Этот номер уже указан" : "Этот email уже указан";
  const warning = <ContactWarning id="contact-match">
    {hasPhone && hasEmail && card.places.length > 1 ? "Телефон и email совпадают с данными сотрудника." : label + " в «" + place.name + "»."}
    <br />{card.profile.fullName} · <Link className="ml-0.5 inline-block rounded-xs font-medium leading-4 underline underline-offset-2 focus-visible:outline-1 focus-visible:outline-offset-1 focus-visible:outline-orange-800 dark:focus-visible:outline-orange-300"
      to={enterpriseEmployeesPage(place.enterpriseId) + "/" + place.employeeId}>Открыть карточку</Link>
  </ContactWarning>;
  return { hasPhone, hasEmail, blocked: conflicts.length > 0, phone: !hasEmail && warning, email: hasEmail && warning };
}

export function ContactWarning({ id, children }: { id?: string; children: React.ReactNode }) {
  return <div id={id} role="status" className="flex min-w-0 items-start gap-2 rounded-lg bg-orange-100/80 px-2.5 py-2 text-[13px] leading-5 text-amber-900 dark:bg-amber-500/15 dark:text-amber-200">
    <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
    <div className="min-w-0 wrap-anywhere">{children}</div>
  </div>;
}
