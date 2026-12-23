import { useId, useState, type FormEvent } from "react";
import { api, APIError } from "@/shared/api/client";
import type { components } from "@/shared/api/schema.gen";
import { Alert } from "@/shared/ui/alert";
import { Button } from "@/shared/ui/button";
import { useQuery } from "@tanstack/react-query";
import { CircleCheck, Eye, EyeOff } from "lucide-react";
import { formatPhone, normalizePhone } from "@/shared/lib/phone";
import { Card, CardContent, CardHeader, CardTitle } from "@/shared/ui/card";
import { Brand, ErrorMessage } from "@/shared/ui/components";
import { Field, FieldDescription, FieldLabel } from "@/shared/ui/field";
import { Input } from "@/shared/ui/input";

type Invitation = components["schemas"]["EnterpriseInvitation"];
type Registration = components["schemas"]["EnterpriseInvitationRegistration"];

export function isInvalidInvitation(error: unknown) {
  return error instanceof APIError && [
    "invitation_revoked", "invitation_expired", "invitation_not_found", "invitation_inactive",
  ].includes(error.code);
}

export function AcceptedInvitationCard({ grouped, root, token, subject, onContinue }: {
  grouped: boolean;
  root: string;
  token: string;
  subject?: string;
  onContinue: () => Promise<void>;
}) {
  const receipt = useQuery({
    queryKey: ["invitation-receipt", subject, root, token],
    enabled: !!subject,
    queryFn: () => api<string[]>(root + "/receipt", { method: "POST", body: JSON.stringify({ token }) }),
    retry: false,
    gcTime: 0,
  });
  const names = receipt.data?.map(name => `«${name}»`);
  const description = names?.length
    ? `Вы подключены к ${grouped ? "предприятиям" : "предприятию"} ${new Intl.ListFormat("ru").format(names)}.`
    : subject
      ? "Список ваших предприятий доступен в личной экосистеме."
      : "Войдите, чтобы перейти в личную экосистему.";
  return (
    <Card className="w-full max-w-lg items-center px-4 py-5 text-center">
      <Brand />
      <h1 className="flex items-center justify-center gap-2 text-xl leading-[26px] font-semibold tracking-tight text-balance">
        <CircleCheck aria-hidden="true" className="size-6 shrink-0 text-primary" />
        {grouped ? "Все приглашения приняты" : "Приглашение принято"}
      </h1>
      <p className="max-w-full text-balance wrap-anywhere text-muted-foreground" role="status">
        {receipt.isLoading ? "Загрузка…" : description}
      </p>
      <Button className="w-full" onClick={() => {
        if (subject) void onContinue();
        else window.location.assign("/api/auth/login?returnTo=/invite");
      }}>
        {subject ? "В личную экосистему" : "Войти"}
      </Button>
    </Card>
  );
}

export function InvalidInvitationCard() {
  return (
    <Card className="w-full max-w-lg items-center px-4 py-5 text-center">
      <Brand />
      <h1 className="text-xl leading-[26px] font-semibold tracking-tight text-balance">
        Ссылка больше не действует
      </h1>
      <Alert className="rounded-[10px] border-0 bg-[#fff3e5] px-4 py-3 text-center leading-[21px] text-balance text-[#a34409] dark:bg-[#382718] dark:text-[#ffb875]">
        Попросите отправителя приглашения прислать новую ссылку.
      </Alert>
    </Card>
  );
}

function displayPhone(value: string) {
  return /^\+7\d{10}$/.test(normalizePhone(value)) ? formatPhone(value) : value;
}

const fields = [
  { name: "lastName", label: "Фамилия", autoComplete: "family-name", maxLength: 200 },
  { name: "firstName", label: "Имя", autoComplete: "given-name", maxLength: 200 },
  { name: "middleName", label: "Отчество", autoComplete: "additional-name", maxLength: 200, optional: true },
  { name: "phone", label: "Телефон", autoComplete: "tel", maxLength: 40, type: "tel" },
  { name: "email", label: "Email", autoComplete: "email", maxLength: 254, type: "email" },
] as const;

export function InvitationRegistration({ invitation, token, root, onLogin, loginPending, loginError, onCreated }: {
  invitation: Invitation;
  token: string;
  root: string;
  onLogin: () => void;
  loginPending: boolean;
  loginError: unknown;
  onCreated: (phone: string) => void;
}) {
  const id = useId();
  const [passwordError, setPasswordError] = useState(false);
  const [registrationError, setRegistrationError] = useState<unknown>();
  const [submitting, setSubmitting] = useState(false);
  const registerAccount = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const confirmation = form.elements.namedItem("confirmPassword") as HTMLInputElement;
    if (values.get("password") !== values.get("confirmPassword")) {
      setPasswordError(true);
      confirmation.focus();
      return;
    }
    const body: Registration = {
      token,
      lastName: String(values.get("lastName")),
      firstName: String(values.get("firstName")),
      middleName: String(values.get("middleName")),
      phone: normalizePhone(String(values.get("phone"))),
      email: String(values.get("email")).trim().toLowerCase(),
      password: String(values.get("password")),
    };
    setRegistrationError(undefined);
    setSubmitting(true);
    try {
      await api<void>(`${root}/register`, { method: "POST", body: JSON.stringify(body) });
      onCreated(body.phone);
    } catch (error) {
      setRegistrationError(error);
    } finally {
      setSubmitting(false);
    }
  };

  if (isInvalidInvitation(registrationError)) return <InvalidInvitationCard />;

  return (
    <div className="w-full min-w-0 max-w-3xl">
      <Brand className="mb-5" />
      <header className="grid gap-y-1 sm:grid-cols-[1fr_auto] sm:items-center sm:gap-x-4">
        <h1 className="text-2xl font-semibold tracking-tight">Приглашение в команду</h1>
        <div className="text-sm sm:col-start-1 sm:row-start-2">
          <p className="font-medium wrap-anywhere">{invitation.grouped ? "Приглашения от" : "Предприятие"} «{invitation.enterpriseName}»</p>
          <p className="mt-1 text-muted-foreground">
            Приглашение действует до {new Date(invitation.expiresAt).toLocaleString("ru-RU", {
              dateStyle: "short", timeStyle: "short",
            })}
          </p>
        </div>
        <div className="mt-2 flex items-center gap-2 text-sm sm:col-start-2 sm:row-start-1 sm:mt-0">
          <span className="hidden text-muted-foreground sm:inline">Есть аккаунт?</span>
          <Button type="button" variant="outline" className="w-full sm:w-auto"
            disabled={loginPending || submitting} onClick={onLogin}>
            <span className="sm:hidden">У меня уже есть аккаунт</span>
            <span className="hidden sm:inline">Войти</span>
          </Button>
        </div>
      </header>
      <ErrorMessage error={loginError} />
      <form className="mt-4 space-y-4" onSubmit={registerAccount}>
        <Card className="gap-3">
          <CardHeader>
            <CardTitle>Личные данные</CardTitle>
            <FieldDescription>Проверьте данные и исправьте их, если нужно.</FieldDescription>
          </CardHeader>
          <CardContent className="grid gap-x-4 gap-y-2 sm:grid-flow-col sm:grid-cols-2 sm:grid-rows-3">
            {fields.map((field) => {
              const value = invitation[field.name];
              const required = !("optional" in field);
              return (
                <Field key={field.name} className="gap-1">
                  <FieldLabel className="font-normal text-muted-foreground" htmlFor={`${id}-${field.name}`}>
                    {field.label}{required ? <span aria-hidden="true">*</span> : " (необязательно)"}
                  </FieldLabel>
                  <Input id={`${id}-${field.name}`} name={field.name} className="sm:h-8"
                    type={"type" in field ? field.type : "text"} autoComplete={field.autoComplete}
                    maxLength={field.maxLength} required={required} disabled={submitting}
                    defaultValue={field.name === "phone" && value ? displayPhone(value) : value}
                    onBlur={field.name === "phone" ? event => {
                      const input = event.currentTarget;
                      input.value = displayPhone(input.value);
                    } : undefined} />
                </Field>
              );
            })}
          </CardContent>
        </Card>
        <Card className="gap-3">
          <CardHeader><CardTitle>Пароль для входа</CardTitle></CardHeader>
          <CardContent>
            <div className="grid gap-3 sm:grid-cols-2 sm:gap-4">
              {(["password", "confirmPassword"] as const).map(name => (
                <InvitationPassword key={name} name={name} disabled={submitting}
                  invalid={name === "confirmPassword" && passwordError}
                  descriptionId={id} onChange={() => setPasswordError(false)} />
              ))}
            </div>
            <FieldDescription id={id} className="mt-2 italic">Минимум 8 символов.</FieldDescription>
            {passwordError && <p id={`${id}-error`} className="text-sm text-destructive" role="alert">Пароли не совпадают.</p>}
          </CardContent>
        </Card>
        <ErrorMessage error={registrationError} />
        <Button type="submit" className="ml-auto flex w-full sm:w-auto" disabled={submitting || loginPending}>
          {submitting ? "Создаём аккаунт…" : "Создать аккаунт"}
        </Button>
      </form>
    </div>
  );
}

function InvitationPassword({ name, disabled, invalid, descriptionId, onChange }: {
  name: "password" | "confirmPassword";
  disabled: boolean;
  invalid: boolean;
  descriptionId: string;
  onChange: () => void;
}) {
  const [visible, setVisible] = useState(false);
  const confirm = name === "confirmPassword";
  return (
    <div className="relative">
      <Input name={name} type={visible ? "text" : "password"} autoComplete="new-password"
        aria-label={confirm ? "Повторите пароль" : "Пароль"}
        placeholder={confirm ? "Повторите пароль" : "Задайте пароль"}
        className="pr-10 sm:h-8" minLength={confirm ? undefined : 8} maxLength={256}
        required disabled={disabled} aria-invalid={invalid} onChange={onChange}
        aria-describedby={invalid ? `${descriptionId}-error` : descriptionId} />
      <Button type="button" variant="ghost" size="icon" className="absolute inset-y-0 right-0 h-full w-9"
        disabled={disabled} aria-label={`${visible ? "Скрыть" : "Показать"} ${confirm ? "повтор пароля" : "пароль"}`}
        onClick={() => setVisible(!visible)}>
        {visible ? <EyeOff /> : <Eye />}
      </Button>
    </div>
  );
}
