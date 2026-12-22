import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "@/shared/api/client";
import type { components } from "@/shared/api/schema.gen";
import { normalizePhone } from "@/shared/lib/phone";
import { Alert, AlertDescription, AlertTitle } from "@/shared/ui/alert";
import { buttonVariants } from "@/shared/ui/button";
import { employeeAPI, enterpriseEmployeesPage, type EmployeeScope } from "./employee-scope";

type Match = components["schemas"]["WorkMatch"];

export function EmployeeContactMatch({ tenant, phone, email }: { tenant: EmployeeScope; phone: string; email: string }) {
  const number = normalizePhone(phone);
  const address = email.trim();
  const body = JSON.stringify({
    phone: /^\+7\d{10}$/.test(number) ? number : undefined,
    email: /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(address) ? address : undefined,
  });
  const path = employeeAPI(tenant) + "/contact-matches";
  const [result, setResult] = useState<{ path: string; body: string; match?: Match }>();
  useEffect(() => {
    if (body === "{}") return;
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
  }, [body, path]);

  if (result?.body !== body || result.path !== path) return null;
  const match = result.match;
  if (!match) return <p role="status" className="text-sm text-muted-foreground">Не удалось проверить совпадения контактов.</p>;
  if (match.state === "none") return null;
  if (match.state === "ambiguous") return <Alert><AlertTitle>Контактные данные совпадают с данными других сотрудников.</AlertTitle></Alert>;
  const card = match.card;
  const place = card?.places.find(item => item.enterpriseId === card.cardEnterpriseId && item.employeeId === card.cardEmployeeId);
  if (!card || !place || !match.allowedActions?.includes("open")) return null;
  const basis = match.basis?.map(kind => kind === "phone" ? "телефон" : "email").join(" и ");
  return <Alert>
    <AlertTitle>{card.profile.fullName} · {place.name}</AlertTitle>
    <AlertDescription>
      <span>{match.basis?.length === 2 ? "Совпадают" : "Совпадает"} {basis}.</span>
      <Link className={buttonVariants({ variant: "outline", size: "sm" })}
        to={enterpriseEmployeesPage(place.enterpriseId) + "/" + place.employeeId}>Открыть карточку</Link>
    </AlertDescription>
  </Alert>;
}
