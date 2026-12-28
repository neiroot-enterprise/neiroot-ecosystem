import { suggestEcosystemName } from "@/features/ecosystem/suggestEcosystemName";
import { subscribeToEmployeeListChanges } from "@/features/ecosystem/employee-assignment-queries";
import { NotificationBell, WorkNotifications } from "./work-notifications";
import {WorkAccess} from "@/features/ecosystem/WorkAccess";
import { ProfilePhotoProvider } from "@/shared/lib/profile-photo";
import { useCallback, useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import { Network } from "lucide-react";
import { CatalogPage, NameDialog } from "@/features/ecosystem/Catalog";
import { useWorkspaceEmployeeAccess, WorkspaceEmployees } from "@/features/ecosystem/WorkspaceEmployees";
import { declineEventRoute, InvitationDeclineTarget } from "@/features/ecosystem/InvitationDeclineTarget";
import { TeamInvitations } from "@/features/ecosystem/TeamInvitations";
import { Employees } from "@/features/ecosystem/Employees";
import { enterpriseEmployeesPage } from "@/features/ecosystem/employee-scope";
import { api, roleNames, setCSRF } from "@/shared/api/client";
import type { components } from "@/shared/api/schema.gen";
import { cn } from "@/shared/lib/utils";
import { Button, buttonVariants } from "@/shared/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/shared/ui/card";
import { Brand, Busy, ErrorMessage } from "@/shared/ui/components";
import { SidebarInset, SidebarProvider } from "@/shared/ui/sidebar";
import { AppHeader, AppSidebar, EcosystemNameForm, FullPage, Invite, Login, Placeholder, subSections } from "./Application";
import { ProfilePage, notificationsPath, profilePath } from "./account-pages";
import { readSession, sessionKey, useSessionActivity, type BrowserSession } from "./session-activity";
import { legacyWorkspaceLocation, modules } from "./navigation-model";

type Session = components["schemas"]["SessionV2"];
type Account = components["schemas"]["AuthenticatedSessionV2"];
type PersonalEcosystem = components["schemas"]["PersonalEcosystem"];
type PersonalEcosystemName = components["schemas"]["PersonalEcosystemNameResult"];

const structurePath = "/ecosystem/structure";
const ecosystemSettingsPath = "/settings/ecosystem";
const ecosystemNamePath = "/api/v2/me/ecosystem/name";

function saveName(name: string) {
  const body: components["schemas"]["PersonalEcosystemName"] = { name };
  return api<void>(ecosystemNamePath, {
    method: "PUT",
    body: JSON.stringify(body),
  });
}

function RepeatLogin({ invitation }: { invitation: boolean }) {
  return (
    <FullPage>
      <Card className="w-full max-w-sm text-center">
        <CardHeader className="gap-3">
          <Brand className="justify-center" />
          <h1 className="text-2xl font-bold">Повторите вход</h1>
          <CardDescription role="alert">Срок сеанса истёк. Войдите снова, чтобы продолжить работу.</CardDescription>
        </CardHeader>
        <CardContent>
          <a className={cn(buttonVariants(), "h-10 w-full")}
            href={invitation ? "/api/auth/login?returnTo=/invite&switchAccount=1" : "/api/auth/login?switchAccount=1"}>
            Войти снова
          </a>
        </CardContent>
      </Card>
    </FullPage>
  );
}

export function ApplicationV2() {
  const client = useQueryClient();
  useEffect(() => subscribeToEmployeeListChanges(client), [client]);
  const navigate = useNavigate();
  const location = useLocation();
  const [logoutError, setLogoutError] = useState<unknown>();
  const session = useQuery({
    queryKey: sessionKey,
    queryFn: ({ signal }) => readSession(signal),
  });
  const account = session.data?.authenticated ? session.data : undefined;

  useEffect(() => {
    setCSRF(account?.csrfToken ?? "");
    return () => setCSRF("");
  }, [account?.csrfToken]);

  const deadline = session.data?.deadline;
  const expired = deadline === 0;
  useSessionActivity(account?.csrfToken);
  const expire = useCallback(() => {
    void client.cancelQueries({ queryKey: sessionKey });
    client.setQueryData<BrowserSession>(sessionKey, { authenticated: false, deadline: 0 });
  }, [client]);

  useEffect(() => {
    if (!expired) return;
    setCSRF("");
    client.removeQueries({ predicate: (query) => query.queryKey[0] !== sessionKey[0] });
    client.getMutationCache().clear();
  }, [client, expired]);

  useEffect(() => {
    if (!account || expired) return;
    const check = () => {
      if (deadline !== undefined && Date.now() >= deadline) expire();
    };
    const timer = deadline === undefined ? undefined : window.setTimeout(expire, Math.max(0, deadline - Date.now()));
    window.addEventListener("neiroot:session-expired", expire);
    window.addEventListener("pageshow", check);
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("neiroot:session-expired", expire);
      window.removeEventListener("pageshow", check);
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [account, deadline, expired, expire]);

  const logout = async () => {
    setLogoutError(undefined);
    try {
      await api("/api/auth/logout", { method: "POST" });
      setCSRF("");
      await client.cancelQueries();
      client.setQueryData<Session>(sessionKey, { authenticated: false });
      client.removeQueries({ queryKey: ["personal-ecosystem"] });
      client.removeQueries({ queryKey: ["catalog"] });
      client.removeQueries({ queryKey: ["navigation"] });
      client.removeQueries({ queryKey: ["employees"] });
      client.removeQueries({ queryKey: ["employee"] });
      client.removeQueries({ queryKey: ["employee-access"] });
      client.removeQueries({ queryKey: ["employee-invitation"] });
      client.removeQueries({ queryKey: ["invitation"] });
      navigate("/login", { replace: true });
    } catch (error) {
      setLogoutError(error);
      void session.refetch();
    }
  };

  if (expired) return <RepeatLogin invitation={location.pathname === "/invite"} />;
  if (session.isPending) return <FullPage><Busy text="Загрузка Neiroot Ecosystem…" /></FullPage>;
  if (session.isError) return <LoadError error={session.error} retry={() => void session.refetch()} />;
  if (location.pathname === "/invite") return <WorkspaceInvite account={account} />;
  if (!account) return <Login returnTo={declineEventRoute.test(location.pathname) ? location.pathname : undefined} />;

  return (
    <ProfilePhotoProvider key={account.subject} subject={account.subject}>
      <PersonalWorkspace account={account} onLogout={logout} logoutError={logoutError} />
    </ProfilePhotoProvider>
  );
}

function WorkspaceInvite({ account }: { account?: Account }) {
  const navigate = useNavigate();
  const client = useQueryClient();
  const name = useQuery({
    enabled: !!account,
    queryKey: ["personal-ecosystem", account?.subject, "name"],
    queryFn: ({ signal }) => api<PersonalEcosystemName>(ecosystemNamePath, { signal }),
  });
  function onboarding(enterpriseName?: string, grouped = false) {
    if (!account) return null;
    if (name.isPending) return <Busy />;
    if (name.isError) return <div className="space-y-2"><ErrorMessage error={name.error} /><Button variant="outline" onClick={() => void name.refetch()}>Повторить</Button></div>;
    if (name.data.name !== null) return null;

    return (
      <div className="space-y-3">
        {enterpriseName ? (
          <div className="space-y-2 text-center text-balance">
            <h2 className="wrap-anywhere text-xl font-semibold">{grouped ? "Приглашения от" : "Вас приглашает"} «{enterpriseName}»</h2>
            <p className="text-sm text-muted-foreground">
              В личной экосистеме вы увидите все свои места работы. Дайте ей название. Его можно изменить в настройках.
            </p>
          </div>
        ) : <h2 className="font-medium">Назовите личную экосистему</h2>}
        <EcosystemNameForm
          key={account.subject}
          saveName={saveName}
          onSaved={async () => { await name.refetch(); }}
          draftKey={`neiroot:invite-ecosystem-name:${account.subject}`}
          placeholder={`Например, ${suggestEcosystemName(account.firstName)}`}
          label="Название моей экосистемы"
          submitLabel={grouped ? "Сохранить и открыть приглашения" : enterpriseName ? "Сохранить и принять приглашение" : "Сохранить"}
        />
        {enterpriseName && (
          <p className="wrap-anywhere text-center text-sm text-balance text-muted-foreground">
            {grouped ? "В разделе «Структура экосистемы» вы сможете принять или отклонить каждое приглашение отдельно." : `Откроется раздел «Структура экосистемы». В нём появится предприятие «${enterpriseName}».`}
          </p>
        )}
      </div>
    );
  }
  return <Invite session={account} workspace onboarding={onboarding} nameReady={name.isSuccess && name.data.name !== null} onAccepted={async () => {
    await client.invalidateQueries({ queryKey: ["personal-ecosystem", account?.subject] });
    navigate(structurePath, { replace: true });
  }} />;
}

function PersonalWorkspace({ account, onLogout, logoutError }: {
  account: Account;
  onLogout: () => void;
  logoutError: unknown;
}) {
  const client = useQueryClient();
  const location = useLocation();
  const navigate = useNavigate();
  const path = location.pathname.replace(/\/$/, "");
  const redirect = legacyWorkspaceLocation(location);
  const isEnterpriseCard = path.startsWith("/ecosystem/businesses/");
  const employees = /^\/ecosystem\/businesses\/([0-9a-f-]{36})\/employees(?:\/([0-9a-f-]{36}|new))?$/.exec(path);
  const employeeAccess = useWorkspaceEmployeeAccess(account.subject, employees?.[1]);
  const ecosystemKey = ["personal-ecosystem", account.subject] as const;
  const ecosystemNameKey = [...ecosystemKey, "name"] as const;
  const ecosystem = useQuery({
    enabled: !redirect && !isEnterpriseCard,
    queryKey: ecosystemKey,
    queryFn: ({ signal }) => api<PersonalEcosystem>("/api/v2/me/ecosystem", { signal }),
  });
  const ecosystemName = useQuery({
    enabled: !redirect && isEnterpriseCard,
    queryKey: ecosystemNameKey,
    queryFn: ({ signal }) => api<PersonalEcosystemName>(ecosystemNamePath, { signal }),
    staleTime: 0,
  });

  if (redirect) return <Navigate to={redirect} replace />;
  if (!isEnterpriseCard && ecosystem.isPending) return <FullPage><Busy text="Открываем личную экосистему…" /></FullPage>;
  if (!isEnterpriseCard && ecosystem.isError) return <LoadError error={ecosystem.error} retry={() => void ecosystem.refetch()} />;

  const personal = ecosystem.data;
  const headerName = isEnterpriseCard && ecosystemName.data ? ecosystemName.data.name : personal?.name;
  const showHeaderName = headerName !== undefined || !isEnterpriseCard || ecosystemName.isError;
  const onNameSaved = async () => {
    await client.invalidateQueries({ queryKey: ecosystemNameKey });
    const updated = await ecosystem.refetch();
    if (updated.isSuccess) client.setQueryData<PersonalEcosystemName>(ecosystemNameKey, { name: updated.data.name });
    navigate(structurePath, { replace: true });
  };

  if (!isEnterpriseCard && personal?.name === null) {
    return (
      <FullPage>
        <Card className="w-full max-w-lg pb-0.5">
          <CardHeader className="justify-items-center text-center">
            <Brand />
            <h1 className="pt-3 text-[21px] leading-[1.3] font-semibold text-balance">Назовите личную экосистему</h1>
            <CardDescription>Название можно изменить в настройках.</CardDescription>
          </CardHeader>
          <CardContent className={logoutError ? "space-y-4" : "space-y-1"}>
            <EcosystemNameForm
              key={personal.id}
              saveName={saveName}
              onSaved={onNameSaved}
              placeholder={`Например, ${suggestEcosystemName(account.firstName)}`}
              draftKey={`neiroot:ecosystem-name:${personal.id}`}
              autoFocus
            />
            <ErrorMessage error={logoutError} />
            <Button type="button" variant="link" className="mx-auto flex" onClick={onLogout}>Выйти из аккаунта</Button>
          </CardContent>
        </Card>
      </FullPage>
    );
  }

  const [moduleId, pathSection = ""] = path.split("/").filter(Boolean);
  const enterpriseTab = employees && !employees[2] && employeeAccess.data?.role === "owner";
  const sectionId = employees && !enterpriseTab ? "employees" : pathSection;
  const selected = modules.find((module) => module.id === moduleId);
  const section = selected?.sections.find(([id]) => id === sectionId);
  const declineEvent = declineEventRoute.exec(path);
  const isAccountPage = path === profilePath || path === notificationsPath || !!declineEvent;
  if (!selected && !isAccountPage) return <Navigate to={structurePath} replace />;
  if (selected && path !== ecosystemSettingsPath && !section) {
    return <Navigate to={{ pathname: `/${selected.id}/${selected.sections[0][0]}`, search: location.search, hash: location.hash }} replace />;
  }

  const isEmployeeList = employees ? !employees[2]
    : selected?.id === "ecosystem" && section?.[0] === "employees";
  return (
    <SidebarProvider defaultOpen={sidebarOpen()} className="min-h-svh bg-background text-foreground">
      <AppSidebar personalNavigation me={account} selected={selected} sectionId={sectionId} onLogout={onLogout} />
      <SidebarInset data-employee-card={employees?.[2] && employees[2] !== "new" ? "" : undefined} className="min-w-0 bg-background">
        <AppHeader compact>
          {showHeaderName && (
            <Link to={ecosystemSettingsPath} aria-label="Настройки личной экосистемы" className={cn(buttonVariants({ variant: "ghost" }), "relative h-8 min-w-0 shrink gap-1.5 px-2 after:absolute after:-inset-y-1 after:inset-x-0")}>
              <Network aria-hidden="true" />
              <span className="truncate">{headerName ?? "Личная экосистема"}</span>
            </Link>
          )}
          <NotificationBell subject={account.subject} />
        </AppHeader>
        <div className={isEmployeeList ? "min-h-0 w-full flex-1" : "mx-auto w-full max-w-[1440px] flex-1 p-4"}>
          <ErrorMessage error={logoutError} className="mb-4" />
          {path === profilePath ? <ProfilePage account={account} historySubject={account.subject} />
            : declineEvent ? <InvitationDeclineTarget enterpriseId={declineEvent[1]} id={declineEvent[2]} subject={account.subject} />
            : path === notificationsPath ? <WorkNotifications subject={account.subject} />
             : path === "/settings/access" && personal ? <WorkAccess key={location.state?.accessEditorKey ?? location.key} enterprises={personal.enterprises} />
            : path === ecosystemSettingsPath ? (
              <section className="max-w-lg space-y-4">
                <h1 className="text-2xl font-semibold">Настройки экосистемы</h1>
                <Card>
                  <CardContent>
                    <EcosystemNameForm saveName={saveName} onSaved={onNameSaved} initialName={personal?.name ?? undefined} />
                  </CardContent>
                </Card>
              </section>
            ) : employees ? <WorkspaceEmployees access={employeeAccess} key={employees[1]} enterpriseId={employees[1]} employeeId={employees[2]} subject={account.subject} />
            : selected?.id === "ecosystem" && section?.[0] === "employees" && personal ? <Employees directory={{ subject: account.subject, enterprises: personal.enterprises }} />
            : selected?.id === "ecosystem" && section?.[0] === "structure" && personal ? <Structure ecosystem={personal} subject={account.subject} />
            : selected?.id === "ecosystem" && (section?.[0] === "businesses" || section?.[0] === "organizations") ? (
              <CatalogPage hasWorkplaces={personal?.enterprises.some(item => item.role !== "owner")} kind={section[0]} tenant={{ id: account.subject, name: headerName ?? "", role: "owner", version: "v2" }} />
            )
            : section && <Placeholder key={section[0]} title={section[1]} subSections={subSections[section[0]]} />}
        </div>
      </SidebarInset>
    </SidebarProvider>
  );
}

function sidebarOpen() {
  try {
    return localStorage.getItem("neiroot-sidebar-open") !== "false";
  } catch {
    return true;
  }
}

function LoadError({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <FullPage>
      <Card className="w-full max-w-md">
        <CardHeader>
          <Brand />
          <CardTitle className="pt-4 text-xl">Не удалось открыть Neiroot Ecosystem</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <ErrorMessage error={error} />
          <Button onClick={retry}>Повторить</Button>
        </CardContent>
      </Card>
    </FullPage>
  );
}

function Structure({ ecosystem, subject }: { ecosystem: PersonalEcosystem; subject: string }) {
  const [creating, setCreating] = useState(false);
  const client = useQueryClient();
  return (
    <section className="space-y-4">
      <h1 className="text-2xl font-semibold tracking-tight md:text-3xl">Структура экосистемы</h1>
      <TeamInvitations subject={subject} />
      <Card className="max-w-xl">
        <CardHeader className="flex flex-wrap items-center justify-between gap-3">
          <CardTitle>Мои предприятия</CardTitle>
          <Button size="sm" onClick={() => setCreating(true)}>Добавить предприятие</Button>
        </CardHeader>
        <CardContent>
          {ecosystem.enterprises.length === 0 ? (
            <p className="text-sm text-muted-foreground">В вашей экосистеме пока нет предприятий.</p>
          ) : (
            <ul className="divide-y">
              {ecosystem.enterprises.map((enterprise) => (
                <li key={enterprise.id} className="flex flex-wrap items-baseline justify-between gap-x-3 py-2">
                  <Link to={enterprise.role === "owner" ? `/ecosystem/businesses/${enterprise.id}` : enterpriseEmployeesPage(enterprise.id)} className="font-medium wrap-anywhere hover:text-primary hover:underline">{enterprise.name}</Link>
                  <span className="text-sm text-muted-foreground">{roleNames[enterprise.role]}</span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
      {creating && (
        <NameDialog title="Добавить предприятие" onClose={() => setCreating(false)} onSave={async (data, key) => {
          await api<components["schemas"]["CreatedEnterprise"]>("/api/v2/enterprises", {
            method: "POST",
            headers: { "Idempotency-Key": key },
            body: JSON.stringify(data),
          });
          await Promise.all([
            client.invalidateQueries({ queryKey: ["personal-ecosystem", subject], exact: true }),
            client.invalidateQueries({ queryKey: ["catalog", subject, "v2"] }),
          ]);
          setCreating(false);
        }} />
      )}
    </section>
  );
}
