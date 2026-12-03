import { useId, useState, type FormEvent } from "react";
import { api } from "@/shared/api/client";
import type { components } from "@/shared/api/schema.gen";
import { Button } from "@/shared/ui/button";
import { ErrorMessage } from "@/shared/ui/components";
import { Field, FieldDescription, FieldLabel } from "@/shared/ui/field";
import { Input } from "@/shared/ui/input";

type Invitation = components["schemas"]["EnterpriseInvitation"];
type Registration = components["schemas"]["EnterpriseInvitationRegistration"];

const fields = [
  { name: "lastName", label: "Фамилия", autoComplete: "family-name", maxLength: 200 },
  { name: "firstName", label: "Имя", autoComplete: "given-name", maxLength: 200 },
  { name: "middleName", label: "Отчество", autoComplete: "additional-name", maxLength: 200, optional: true },
  { name: "phone", label: "Телефон", autoComplete: "tel", maxLength: 40, type: "tel" },
  { name: "email", label: "Email", autoComplete: "email", maxLength: 254, type: "email" },
] as const;

export function InvitationRegistration({ invitation, token, root, onLogin, loginPending, accountCreated, onCreated }: {
  invitation: Invitation;
  token: string;
  root: string;
  onLogin: () => void;
  loginPending: boolean;
  accountCreated: boolean;
  onCreated: () => void;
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
      phone: String(values.get("phone")),
      email: String(values.get("email")).trim().toLowerCase(),
      password: String(values.get("password")),
    };
    setRegistrationError(undefined);
    setSubmitting(true);
    try {
      await api<void>(`${root}/register`, { method: "POST", body: JSON.stringify(body) });
      onCreated();
    } catch (error) {
      setRegistrationError(error);
    } finally {
      setSubmitting(false);
    }
  };

  if (accountCreated) {
    return <>
      <FieldDescription>Аккаунт создан. Войдите со своим паролем, чтобы принять приглашение.</FieldDescription>
      <Button type="button" className="w-full" disabled={loginPending} onClick={onLogin}>Войти и продолжить</Button>
    </>;
  }

  return <>
    <form className="space-y-4" onSubmit={(event) => void registerAccount(event)}>
      <FieldDescription>Проверьте данные, которые указали при приглашении, и придумайте пароль.</FieldDescription>
      <div className="grid gap-3 sm:grid-cols-2">
        {fields.map((field) => (
          <Field key={field.name} className={field.name === "middleName" ? "sm:col-span-2" : undefined}>
            <FieldLabel htmlFor={`${id}-${field.name}`}>{field.label}{"optional" in field ? " (необязательно)" : ""}</FieldLabel>
            <Input id={`${id}-${field.name}`} name={field.name}
              type={"type" in field ? field.type : "text"} autoComplete={field.autoComplete}
              maxLength={field.maxLength} required={!("optional" in field)} defaultValue={invitation[field.name]} disabled={submitting} />
          </Field>
        ))}
        <Field>
          <FieldLabel htmlFor={`${id}-password`}>Пароль</FieldLabel>
          <Input id={`${id}-password`} name="password" type="password" autoComplete="new-password" minLength={8} maxLength={256}
            required disabled={submitting} onChange={() => setPasswordError(false)} />
        </Field>
        <Field>
          <FieldLabel htmlFor={`${id}-confirm-password`}>Повторите пароль</FieldLabel>
          <Input id={`${id}-confirm-password`} name="confirmPassword" type="password" autoComplete="new-password" maxLength={256}
            required disabled={submitting} aria-invalid={passwordError}
            aria-describedby={passwordError ? `${id}-password-error` : undefined} onChange={() => setPasswordError(false)} />
        </Field>
      </div>
      {passwordError && <p id={`${id}-password-error`} className="text-sm text-destructive" role="alert">Пароли не совпадают.</p>}
      <ErrorMessage error={registrationError} />
      <Button type="submit" className="w-full" disabled={submitting}>{submitting ? "Создаём аккаунт…" : "Создать аккаунт"}</Button>
    </form>
    <Button type="button" variant="outline" className="w-full" disabled={loginPending || submitting} onClick={onLogin}>У меня уже есть аккаунт</Button>
  </>;
}
