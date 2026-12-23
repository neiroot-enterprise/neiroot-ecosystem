import { isLocalPreview } from "@/shared/lib/local-preview";
import type { components } from "@/shared/api/schema.gen";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, Navigate, useBlocker, useLocation, useNavigate } from "react-router-dom";
import {
  Bell,
  ChevronsUpDown,
  Construction,
  LogOut,
  Network,
  UserRound,
} from "lucide-react";
import {
  APIError,
  api,
  setCSRF,
  type Session,
  type Tenant,
  type Invitation,
} from "@/shared/api/client";
import { Alert } from "@/shared/ui/alert";
import { Brand, Busy, ErrorMessage } from "@/shared/ui/components";
import { ProfilePhotoProvider, useProfilePhoto } from "@/shared/lib/profile-photo";
import { ThemeToggle } from "@/shared/ui/theme-toggle";
import { Button, buttonVariants } from "@/shared/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/shared/ui/card";
import { Input } from "@/shared/ui/input";
import { Field, FieldDescription, FieldLabel } from "@/shared/ui/field";
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "@/shared/ui/combobox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu";
import { Avatar, AvatarFallback, AvatarImage } from "@/shared/ui/avatar";
import { NotificationsPage, notificationsPath, ProfilePage, profilePath } from "./account-pages";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarRail,
  SidebarTrigger,
  useSidebar,
} from "@/shared/ui/sidebar";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/shared/ui/alert-dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/shared/ui/tabs";
import {
  Employees,
  CreateEmployee,
  EmployeeCard,
} from "@/features/ecosystem/Employees";
import { AcceptedInvitationCard, InvalidInvitationCard, InvitationRegistration, isInvalidInvitation } from "@/features/ecosystem/InvitationRegistration";
import { EmployeeConfirmationSheet } from "@/features/ecosystem/employee-confirmation-sheet";
import { legacyWorkspaceLocation, modules, type Module } from "./navigation-model";
import { NavigationMenu } from "./navigation-menu";
import { CatalogPage } from "@/features/ecosystem/Catalog";

export const subSections: Record<string, string[]> = {
  cash: ["Список касс", "Движение по кассе"],
  banks: ["Банковские счета", "Движение по счетам"],
  loans: ["Договоры", "Начисления"],
  payroll: ["Движение по зарплате", "Виды начислений и удержаний"],
  organizations: ["Список организаций"],
  contracts: ["Список договоров"],
  counterparties: ["Список контрагентов"],
  catalog: ["Список номенклатуры"],
  invoices: ["Список счетов на оплату"],
  acts: ["Список актов выполненных работ"],
};

export function Application() {
  const client = useQueryClient();
  const location = useLocation();
  const navigate = useNavigate();
  const [dirty, setDirtyState] = useState(false);
  const dirtyRef = useRef(false);
  const setDirty = useCallback((value: boolean) => {
    dirtyRef.current = value;
    setDirtyState(value);
  }, []);
  const [switchTo, setSwitchTo] = useState<string>();
  const [switching, setSwitching] = useState(false);
  const [globalError, setGlobalError] = useState<unknown>();
  const session = useQuery({
    queryKey: ["session"],
    queryFn: () => api<Session>("/api/v1/session"),
  });
  useEffect(() => {
    if (session.data?.authenticated) setCSRF(session.data.csrfToken);
    else setCSRF("");
  }, [session.data]);
  useEffect(() => {
    const listener = () => {
      client.clear();
      setCSRF("");
      navigate("/login");
    };
    window.addEventListener("neiroot:session-expired", listener);
    return () =>
      window.removeEventListener("neiroot:session-expired", listener);
  }, [client, navigate]);
  useEffect(() => {
    const listener = (event: BeforeUnloadEvent) => {
      if (dirty) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", listener);
    return () => window.removeEventListener("beforeunload", listener);
  }, [dirty]);
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      dirtyRef.current && currentLocation.pathname !== nextLocation.pathname,
  );
  const changeTenant = async (id: string) => {
    setGlobalError(undefined);
    setSwitching(true);
    try {
      await api("/api/v1/session/tenant", {
        method: "POST",
        body: JSON.stringify({ tenantId: id }),
      });
      await client.cancelQueries();
      client.clear();
      setDirty(false);
      navigate("/ecosystem/employees");
      await client.fetchQuery({
        queryKey: ["session"],
        queryFn: () => api<Session>("/api/v1/session"),
      });
    } catch (error) {
      setGlobalError(error);
    } finally {
      setSwitching(false);
      setSwitchTo(undefined);
    }
  };
  const logout = async () => {
    setGlobalError(undefined);
    try {
      await api("/api/auth/logout", { method: "POST" });
      setDirty(false);
      client.clear();
      setCSRF("");
      navigate("/login");
    } catch (error) {
      setGlobalError(error);
      client.invalidateQueries({ queryKey: ["session"] });
    }
  };
  if (session.isPending || switching)
    return (
      <FullPage>
        <Busy
          text={switching ? "Переключаем экосистему…" : "Загрузка Neiroot Ecosystem…"}
        />
      </FullPage>
    );
  if (session.error)
    return (
      <FullPage>
        <Card className="w-full max-w-md">
          <CardHeader>
            <Brand />
            <CardTitle className="pt-4 text-xl">
              Не удалось открыть Neiroot Ecosystem
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <ErrorMessage error={session.error} />
            <Button onClick={() => session.refetch()}>Повторить</Button>
          </CardContent>
        </Card>
      </FullPage>
    );
  if (location.pathname === "/invite")
    return (
      <Invite
        session={session.data}
        onAccepted={async () => {
          client.clear();
          navigate("/ecosystem/employees");
        }}
      />
    );
  if (!session.data?.authenticated) return <Login />;
  const me = session.data;
  const tenant =
    me.tenants.find((item) => item.id === me.activeTenantId) || me.tenants[0];
  if (!tenant)
    return (
      <Onboarding
        onCreated={async () => {
          client.clear();
          navigate("/ecosystem/employees");
        }}
        fullName={me.fullName}
      />
    );
  if (location.pathname === "/") return <Navigate to="/ecosystem/employees" replace />;
  const redirect = legacyWorkspaceLocation(location);
  if (redirect) {
    return <Navigate to={redirect} replace />;
  }
  const segments = location.pathname.split("/").filter(Boolean);
  const selected =
    modules.find((module) => module.id === segments[0]) || modules[0];
  const section =
    selected.sections.find((item) => item[0] === segments[1]) ||
    selected.sections[0];
  const accountPath = location.pathname.replace(/\/$/, "");
  const isAccountPage = accountPath === profilePath || accountPath === notificationsPath;
  const isEmployees = !isAccountPage && selected.id === "ecosystem" && section[0] === "employees";
  const defaultOpen = (() => {
    try {
      return localStorage.getItem("neiroot-sidebar-open") !== "false";
    } catch {
      return true;
    }
  })();
  return (
    <ProfilePhotoProvider key={me.subject} subject={me.subject}>
    <SidebarProvider
      defaultOpen={defaultOpen}
      className="min-h-svh bg-background text-foreground"
    >
      <AppSidebar
        me={me}
        tenantId={tenant.id}
        selected={isAccountPage ? undefined : selected}
        sectionId={section[0]}
        onLogout={logout}
      />
      <SidebarInset className="min-w-0 bg-background">
        <TenantHeader
          tenant={tenant}
          dirty={dirty}
          onTenantChange={(id) => {
            if (dirty) setSwitchTo(id);
            else void changeTenant(id);
          }}
          tenants={me.tenants}
        />
        <div
          className={isEmployees && !segments[2] ? "min-h-0 w-full flex-1" : "mx-auto w-full max-w-[1440px] flex-1 p-4"}
          key={tenant.id}
        >
          <ErrorMessage error={globalError} className="mb-4" />
          {accountPath === profilePath ? (
            <ProfilePage account={me} />
          ) : accountPath === notificationsPath ? (
            <NotificationsPage />
          ) : isEmployees ? (
            segments[2] === "new" ? (
              <CreateEmployee tenant={tenant} onDirty={setDirty} />
            ) : segments[2] ? (
              <EmployeeCard
                key={segments[2]}
                tenant={tenant}
                id={segments[2]}
                onDirty={setDirty}
              />
            ) : (
              <Employees tenant={tenant} />
            )
          ) : selected.id === "ecosystem" &&
            (section[0] === "businesses" || section[0] === "organizations") ? (
            <div>
              <CatalogPage
                key={section[0]}
                tenant={tenant}
                kind={section[0]}
                onDirty={setDirty}
              />
            </div>
          ) : (
            <Placeholder
              title={section[1]}
              subSections={subSections[section[0]]}
            />
          )}
        </div>
      </SidebarInset>
      {isEmployees ? (
        <EmployeeConfirmationSheet
          open={blocker.state === "blocked"}
          onOpenChange={(open) => {
            if (!open && blocker.state === "blocked") blocker.reset?.();
          }}
          title="Есть несохранённые данные"
          description="Покинуть форму и отменить введённые изменения?"
          cancelLabel="Продолжить"
          confirmLabel="Покинуть"
          destructive
          onConfirm={() => {
            setDirty(false);
            blocker.proceed?.();
          }}
        />
      ) : (
      <AlertDialog
        open={blocker.state === "blocked"}
        onOpenChange={(open) => {
          if (!open && blocker.state === "blocked") blocker.reset?.();
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Есть несохранённые данные</AlertDialogTitle>
            <AlertDialogDescription>
              Покинуть форму и отменить введённые изменения?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Продолжить заполнение</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                setDirty(false);
                blocker.proceed?.();
              }}
            >
              Покинуть форму
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      )}
      {isEmployees ? (
        <EmployeeConfirmationSheet
          open={!!switchTo}
          onOpenChange={(open) => {
            if (!open) setSwitchTo(undefined);
          }}
          title="Сменить экосистему?"
          description="Форма будет закрыта. Несохранённые изменения будут потеряны."
          cancelLabel="Остаться"
          confirmLabel="Переключить"
          onConfirm={() => {
            if (switchTo) {
              setDirty(false);
              void changeTenant(switchTo);
            }
          }}
        />
      ) : (
      <AlertDialog
        open={!!switchTo}
        onOpenChange={(open) => {
          if (!open) setSwitchTo(undefined);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Сменить экосистему?</AlertDialogTitle>
            <AlertDialogDescription>
              Форма будет закрыта. Несохранённые изменения будут потеряны.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Остаться</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (switchTo) {
                  setDirty(false);
                  void changeTenant(switchTo);
                }
              }}
            >
              Переключить
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      )}
    </SidebarProvider>
    </ProfilePhotoProvider>
  );
}

type EcosystemOption = Pick<Tenant, "id" | "name"> & { demo?: true };

const demoEcosystem = {
  id: "demo-autoattribute",
  name: "Автоатрибут",
  demo: true,
} satisfies EcosystemOption;

function TenantHeader({
  tenant,
  tenants,
  dirty,
  onTenantChange,
}: {
  tenant: Tenant;
  tenants: Tenant[];
  dirty: boolean;
  onTenantChange: (id: string) => void;
}) {
  const hasRealOption = tenants.some(
    ({ name }) => name.trim().toLowerCase() === demoEcosystem.name.toLowerCase(),
  );
  const options = isLocalPreview && !hasRealOption ? [...tenants, demoEcosystem] : tenants;

  return (
    <AppHeader dirty={dirty}>
        <Combobox<EcosystemOption>
          items={options}
          value={tenant}
          itemToStringLabel={(item) => item.name}
          itemToStringValue={(item) => item.id}
          isItemEqualToValue={(item, value) => item.id === value.id}
          onValueChange={(value) => {
            if (value && !value.demo && value.id !== tenant.id) {
              onTenantChange(value.id);
            }
          }}
        >
          <ComboboxInput
            aria-label="Экосистема"
            placeholder="Выберите экосистему"
            className="w-[215px]"
            icon={<Network className="size-4" />}
          />
          <ComboboxContent align="end">
            <ComboboxEmpty>Экосистемы не найдены</ComboboxEmpty>
            <ComboboxList>
              {(item: EcosystemOption) => (
                <ComboboxItem key={item.id} value={item} disabled={item.demo}>
                  <span className="min-w-0 break-words">{item.name}</span>
                  {item.demo && (
                    <span className="ml-auto text-xs text-muted-foreground">
                      Демо
                    </span>
                  )}
                </ComboboxItem>
              )}
            </ComboboxList>
          </ComboboxContent>
        </Combobox>
    </AppHeader>
  );
}

export function AppHeader({ children, dirty, compact }: { children: ReactNode; dirty?: boolean; compact?: boolean }) {
  return (
    <header className="sticky top-0 z-40 flex h-14 items-center gap-2 border-b bg-sidebar px-3 md:px-4">
      <SidebarTrigger className="md:hidden" />
      <Brand className="ml-1 md:hidden" />
      <div className={compact ? "ml-auto flex min-w-0 items-center gap-px" : "ml-auto flex min-w-0 items-center gap-1.5"}>
        {children}
        <ThemeToggle className={compact ? "relative size-8 after:absolute after:-inset-y-1 after:inset-x-0 pointer-coarse:w-10" : undefined} />
      </div>
      {dirty && (
        <span className="sr-only" role="status">
          Есть несохранённые изменения
        </span>
      )}
    </header>
  );
}

export function AppSidebar({
  tenantId,
  personalNavigation,
  me,
  selected,
  sectionId,
  onLogout,
}: {
  tenantId?: string;
  personalNavigation?: boolean;
  me: Pick<Extract<Session, { authenticated: true }>, "subject" | "lastName" | "firstName" | "email">;
  selected: Module | undefined;
  sectionId: string;
  onLogout: () => void;
}) {
  const navigate = useNavigate();
  const { state, setOpenMobile, isMobile } = useSidebar();
  const compactProfile = state === "collapsed" && !isMobile;
  const nameParts = [me.lastName?.trim() ?? "", me.firstName?.trim() ?? ""].filter(
    Boolean,
  );
  const profileName = nameParts.join(" ") || "Профиль";
  const initials = nameParts
    .map((part) => part[0])
    .join("")
    .toUpperCase();
  const profileMark = initials || <UserRound className="size-3.5" />;
  const { saved: { photo }, loading: photoLoading } = useProfilePhoto();
  const profileAvatar = (
    <Avatar
      aria-hidden="true"
      className="in-data-[slot=sidebar-footer]:size-[34px]"
    >
      {photo && <AvatarImage src={photo} alt="" />}
      {!photoLoading && (
        <AvatarFallback
          className="bg-primary/10 text-primary"
          render={(props, state) =>
            !photo || state.imageLoadingStatus === "error" ? <span {...props} /> : <span hidden />
          }
        >
          {profileMark}
        </AvatarFallback>
      )}
    </Avatar>
  );
  const follow = (path: string) => {
    if (isMobile) setOpenMobile(false);
    navigate(path);
  };
  return (
    <Sidebar collapsible="icon" aria-label="Главное меню">
      <div className="flex size-full overflow-hidden">
        <div className="flex size-full shrink-0 flex-col md:group-data-[state=expanded]:w-[calc(var(--sidebar-width)-1px)]">
          <SidebarHeader className="h-14 justify-center border-b border-sidebar-border p-2">
            <div className="flex w-full min-w-0 items-center gap-2">
              <Brand className="min-w-0 px-1 group-data-[collapsible=icon]:hidden" />
              <SidebarTrigger className="ml-auto shrink-0 group-data-[collapsible=icon]:mx-auto" />
            </div>
          </SidebarHeader>
          <SidebarContent>
            <SidebarGroup>
              <SidebarGroupLabel>Разделы</SidebarGroupLabel>
              <SidebarGroupContent>
                <NavigationMenu key={me.subject + ":" + (tenantId ?? "")} subject={me.subject} tenantId={tenantId} personalNavigation={personalNavigation} selectedId={selected?.id} sectionId={sectionId} onFollow={follow} />
              </SidebarGroupContent>
            </SidebarGroup>
          </SidebarContent>
          <SidebarFooter className="border-t border-sidebar-border">
            <SidebarMenu>
              <SidebarMenuItem>
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={
                      <SidebarMenuButton
                        size="lg"
                        className="h-[34px] px-0 group-data-[collapsible=icon]:size-[34px]! group-data-[collapsible=icon]:justify-start group-data-[collapsible=icon]:rounded-full data-[popup-open]:bg-sidebar-accent data-[popup-open]:text-sidebar-accent-foreground"
                        aria-label="Меню профиля"
                      />
                    }
                  >
                    {profileAvatar}
                    {!compactProfile && (
                      <>
                        <span className="min-w-0 flex-1 truncate text-left text-[15px] font-medium">
                          {profileName}
                        </span>
                        <ChevronsUpDown
                          aria-hidden="true"
                          className="ml-auto size-[18px]!"
                        />
                      </>
                    )}
                  </DropdownMenuTrigger>
                  <DropdownMenuContent
                    side={isMobile ? "top" : "right"}
                    align="end"
                    sideOffset={8}
                    className="w-62 max-w-(--available-width)"
                  >
                    <DropdownMenuGroup>
                      <DropdownMenuLabel className="flex items-center gap-2 px-1 py-1.5">
                        {profileAvatar}
                        <span className="grid min-w-0 flex-1">
                          <span className="truncate text-sm text-foreground">
                            {profileName}
                          </span>
                          <span className="wrap-anywhere font-normal text-muted-foreground">
                            {me.email}
                          </span>
                        </span>
                      </DropdownMenuLabel>
                    </DropdownMenuGroup>
                    <DropdownMenuSeparator />
                    <DropdownMenuGroup>
                      <DropdownMenuItem
                        onClick={() => follow(profilePath)}
                      >
                        <UserRound />
                        Профиль
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onClick={() => follow(notificationsPath)}
                      >
                        <Bell />
                        Уведомления
                      </DropdownMenuItem>
                    </DropdownMenuGroup>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onClick={() => void onLogout()}>
                      <LogOut />
                      Выход
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarFooter>
        </div>
      </div>
      <SidebarRail />
    </Sidebar>
  );
}

export function Login({ returnTo }: { returnTo?: string }) {
  useEffect(() => {
    window.location.replace(returnTo ? "/api/auth/login?returnTo=" + encodeURIComponent(returnTo) : "/api/auth/login");
  }, [returnTo]);
  return (
    <FullPage>
      <Busy text="Открываем страницу входа…" />
    </FullPage>
  );
}

function Onboarding({
  fullName,
  onCreated,
}: {
  fullName: string;
  onCreated: () => Promise<void>;
}) {
  return (
    <FullPage>
      <Card className="w-full max-w-lg">
        <CardHeader>
          <Brand />
          <h1 className="pt-5 text-2xl leading-snug font-semibold">
            Создайте экосистему
          </h1>
          <CardDescription>
            {fullName}, здесь вы сможете вести предприятия, их структуру и
            команду.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <EcosystemNameForm
            saveName={(name) => api<Tenant>("/api/v1/onboarding", {
              method: "POST",
              body: JSON.stringify({ name }),
            })}
            onSaved={onCreated}
            autoFocus
            submitLabel="Создать экосистему"
            savingLabel="Создаём…"
          />
        </CardContent>
      </Card>
    </FullPage>
  );
}

export function EcosystemNameForm({
  saveName,
  onSaved,
  initialName = "",
  placeholder = "Название вашей экосистемы",
  label = "Название экосистемы",
  draftKey,
  autoFocus,
  submitLabel = "Сохранить",
  savingLabel = "Сохраняем…",
}: {
  saveName: (name: string) => Promise<unknown>;
  onSaved: () => void | Promise<void>;
  initialName?: string;
  placeholder?: string;
  label?: string;
  draftKey?: string;
  autoFocus?: boolean;
  submitLabel?: string;
  savingLabel?: string;
}) {
  const [name, setName] = useState(() => {
    try {
      return draftKey ? (sessionStorage.getItem(draftKey) ?? initialName) : initialName;
    } catch {
      return initialName;
    }
  });
  const mutation = useMutation({
    mutationFn: saveName,
    onSuccess: async () => {
      if (draftKey) {
        try {
          sessionStorage.removeItem(draftKey);
        } catch {}
      }
      await onSaved();
    },
  });
  return (
    <form className="space-y-5" onSubmit={(event) => {
      event.preventDefault();
      if (name.trim() && !mutation.isPending) mutation.mutate(name);
    }}>
      <Field>
        <FieldLabel htmlFor="tenant-name">{label}</FieldLabel>
        <Input
          id="tenant-name"
          autoFocus={autoFocus}
          required
          maxLength={120}
          value={name}
          disabled={mutation.isPending}
          onChange={(event) => {
            const value = event.target.value;
            setName(value);
            if (draftKey) {
              try {
                sessionStorage.setItem(draftKey, value);
              } catch {}
            }
          }}
          placeholder={placeholder}
        />
      </Field>
      <ErrorMessage error={mutation.error} />
      <Button type="submit" className="h-auto min-h-10 w-full whitespace-normal" disabled={mutation.isPending || !name.trim()}>
        {mutation.isPending ? savingLabel : submitLabel}
      </Button>
    </form>
  );
}

export function Placeholder({
  title,
  subSections,
}: {
  title: string;
  subSections?: string[];
}) {
  const [active, setActive] = useState("0");
  return (
    <section className="space-y-2">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight md:text-3xl">
          {title}
        </h1>
      </div>
      <Tabs value={active} onValueChange={(value) => setActive(String(value))}>
        {subSections && (
          <TabsList aria-label={title}>
            {subSections.map((text, index) => (
              <TabsTrigger key={text} value={String(index)}>
                {text}
              </TabsTrigger>
            ))}
          </TabsList>
        )}
        {(subSections || [title]).map((text, index) => (
          <TabsContent key={text} value={String(index)}>
            <DevelopmentNotice title={text} message="Этот раздел появится на следующем этапе." />
          </TabsContent>
        ))}
      </Tabs>
    </section>
  );
}

export function DevelopmentNotice({ title, message }: { title?: string; message: string }) {
  return (
    <Card className="min-h-64 items-center justify-center text-center">
      <CardContent className="flex flex-col items-center gap-3">
        <span className="rounded-xl bg-muted p-3">
          <Construction className="size-7 text-muted-foreground" />
        </span>
        <div className="space-y-1">
          {title && <h2 className="font-medium">{title}</h2>}
          <p className="text-sm text-muted-foreground">{message}</p>
        </div>
      </CardContent>
    </Card>
  );
}

export function Invite({
  session,
  onAccepted,
  workspace = false,
  onboarding,
  nameReady = false,
}: {
  session?: { authenticated: boolean; subject?: string; email?: string; firstName?: string; lastName?: string; fullName?: string };
  onAccepted: () => Promise<void>;
  workspace?: boolean;
  onboarding?: (enterpriseName?: string, grouped?: boolean) => ReactNode;
  nameReady?: boolean;
}) {
  const storageKey = workspace ? "neiroot-enterprise-invitation" : "neiroot-invitation";
  const navigate = useNavigate();
  const [registration, setRegistration] = useState<{ token: string; phone: string }>();
  const loginStarted = useRef<string | null>(null);
  const autoStartedToken = useRef<string | undefined>(undefined);
  const location = useLocation();
  const [savedTarget, setSavedTarget] = useState<{ token: string; enterpriseId: string | null } | null>(() => {
    try {
      const saved = sessionStorage.getItem(storageKey);
      if (!saved) return null;
      if (!workspace) return { token: saved, enterpriseId: null };
      const parsed = JSON.parse(saved);
      if (typeof parsed?.token === "string" && (parsed.enterpriseId === null || typeof parsed.enterpriseId === "string")) {
        return { token: parsed.token, enterpriseId: parsed.enterpriseId };
      }
    } catch {
      // The fragment can still be used when session storage is unavailable.
    }
    return null;
  });
  const params = new URLSearchParams(location.hash.slice(1));
  const incomingToken = params.get("token");
  const incomingEnterprise = workspace ? params.get("enterpriseId") : null;
  const token = incomingToken || savedTarget?.token;
  const enterpriseId = incomingToken ? incomingEnterprise : savedTarget?.enterpriseId;
  useEffect(() => {
    if (!incomingToken) return;
    const target = { token: incomingToken, enterpriseId: incomingEnterprise };
    setSavedTarget(target);
    try {
      sessionStorage.setItem(storageKey, workspace ? JSON.stringify(target) : incomingToken);
    } catch {
      // Keep using the invitation in memory for this page.
    }
    void navigate("/invite", { replace: true });
  }, [incomingToken, incomingEnterprise, navigate, storageKey, workspace]);
  const root = workspace && enterpriseId
    ? `/api/v2/enterprises/${encodeURIComponent(enterpriseId)}/invitations`
    : "/api/v1/invitations";
  const query = useQuery({
    queryKey: ["invitation", root, token],
    enabled: !!token,
    queryFn: () =>
      api<Invitation | components["schemas"]["EnterpriseInvitation"]>(`${root}/resolve`, {
        method: "POST",
        body: JSON.stringify({ token }),
      }),
    retry: false,
  });
  const accept = useMutation({
    mutationKey: ["accept-invitation", root, token],
    mutationFn: () =>
      api<unknown>(`${root}/${query.data && "grouped" in query.data && query.data.grouped ? "claim" : "accept"}`, {
        method: "POST",
        body: JSON.stringify({ token }),
      }),
    onSuccess: async () => {
      try { sessionStorage.removeItem(storageKey); } catch { /* Storage is optional. */ }
      await onAccepted();
    },
  });
  const invitationLogin = "/api/auth/login?returnTo=/invite&switchAccount=1";
  const startLogin = async (created?: { phone: string; enterpriseName: string }) => {
    if (!enterpriseId || !token) {
      window.location.assign(invitationLogin);
      return;
    }
    const result = await api<components["schemas"]["InvitationLoginRedirect"]>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ enterpriseId, token }),
    });
    if (created) {
      // Only the matching Keycloak navigation in this tab may use these display hints.
      const url = new URL(result.authorizationUrl);
      const state = url.searchParams.get("state");
      if (state && url.origin === window.location.origin) {
        try {
          sessionStorage.setItem("neiroot-created-login", JSON.stringify({
            ...created, state, expires: Date.now() + 10 * 60_000,
          }));
        } catch {
          // The standard login form still works without storage.
        }
      }
    }
    window.location.assign(result.authorizationUrl);
  };
  const login = useMutation({ mutationFn: startLogin });
  const switchAccount = useMutation({
    mutationFn: async (registration: boolean) => {
      try {
        await api("/api/auth/logout", { method: "POST" });
      } catch (error) {
        if (!(error instanceof APIError && error.code === "sso_logout_failed")) throw error;
      }
      if (registration) window.location.assign("/invite");
      else await startLogin();
    },
  });
  const employeeInvitation = query.data && "enterpriseName" in query.data ? query.data : undefined;
  const recipientMatches = session?.email?.toLowerCase() === query.data?.email.toLowerCase();
  const accountCreated = !!employeeInvitation && (employeeInvitation.accountCreated || registration?.token === token);
  const automaticAcceptance = !!(!query.error && (accountCreated || employeeInvitation?.grouped) && session?.authenticated && recipientMatches && nameReady);
  const showInvitationDetails = !employeeInvitation ||
    (!session?.authenticated ? !accountCreated : !recipientMatches);
  const accountMismatch = !!employeeInvitation && !!session?.authenticated && !recipientMatches;
  const namingInvitation = employeeInvitation && (accountCreated || employeeInvitation.grouped) && recipientMatches && !nameReady ? employeeInvitation.enterpriseName : undefined;
  const showConfirmationSummary = !!employeeInvitation && !!session?.authenticated && recipientMatches && !accountCreated;
  const displayName = [session?.lastName, session?.firstName].map(part => part?.trim()).filter(Boolean).join(" ") ||
    session?.fullName?.trim() || session?.email;
  const { isIdle, mutate: acceptInvitation } = accept;

  useEffect(() => {
    if (!automaticAcceptance || !isIdle || autoStartedToken.current === token) return;
    autoStartedToken.current = token;
    acceptInvitation();
  }, [automaticAcceptance, isIdle, token, acceptInvitation]);

  const createdLogin = token && employeeInvitation && accountCreated && !session?.authenticated && !query.error
    ? { phone: registration?.token === token ? registration.phone : employeeInvitation.phone,
        enterpriseName: employeeInvitation.enterpriseName }
    : null;
  const returningLogin = !!(token && employeeInvitation?.loginRequired && !session?.authenticated && !query.error);
  const { mutate: openLogin } = login;
  useEffect(() => {
    if ((!createdLogin && !returningLogin) || !token || loginStarted.current === token) return;
    loginStarted.current = token;
    openLogin(createdLogin ?? undefined);
  }, [createdLogin, returningLogin, token, openLogin]);

  if (workspace && enterpriseId && token && query.error instanceof APIError &&
    (query.error.code === "invitation_accepted" || query.error.code === "invitation_group_accepted")) {
    return (
      <FullPage>
        <AcceptedInvitationCard grouped={query.error.code === "invitation_group_accepted"}
          root={root} token={token} subject={session?.authenticated ? session.subject : undefined}
          onContinue={async () => {
            try { sessionStorage.removeItem(storageKey); } catch { /* Storage is optional. */ }
            await onAccepted();
          }} />
      </FullPage>
    );
  }

  if (workspace && token && (isInvalidInvitation(query.error) || isInvalidInvitation(accept.error))) {
    return <FullPage><InvalidInvitationCard /></FullPage>;
  }

  if (createdLogin || returningLogin) {
    return (
      <FullPage>
        {login.isError ? (
          <Card className="w-full max-w-lg text-center">
            <CardHeader className="justify-items-center gap-3">
              <Brand />
              <CardTitle className="text-lg">{returningLogin ? "Вход по приглашению" : "Аккаунт создан"}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <Alert className="border-0 bg-[#fff3e5] py-3 text-center text-[#a34409] dark:bg-[#382718] dark:text-[#ffb875]">
                <p>Не удалось открыть страницу входа.<br />Попробуйте ещё раз.</p>
              </Alert>
              <Button className="w-full" onClick={() => openLogin(createdLogin ?? undefined)}>Повторить вход</Button>
            </CardContent>
          </Card>
        ) : <Busy text="Открываем страницу входа…" />}
      </FullPage>
    );
  }

  if (token && employeeInvitation && !session?.authenticated && !accountCreated && !query.error) {
    return (
      <FullPage>
        <InvitationRegistration key={token} invitation={employeeInvitation} root={root} token={token}
          onLogin={() => login.mutate()} loginPending={login.isPending} loginError={login.error}
          onCreated={phone => setRegistration({ token, phone })} />
      </FullPage>
    );
  }

  return (
    <FullPage dynamicHeight={!token}>
      <Card className="w-full max-w-lg">
        <CardHeader className={!token || showConfirmationSummary || accountMismatch || namingInvitation ? "justify-items-center wrap-anywhere text-center" : undefined}>
          <Brand className={showConfirmationSummary ? "mb-3" : undefined} />
          {showInvitationDetails && <CardTitle className="pt-5 text-2xl">Приглашение в команду</CardTitle>}
          {showConfirmationSummary && (
            <>
              <FieldDescription>Вы вошли как {displayName}</FieldDescription>
              <CardDescription>{employeeInvitation.grouped ? "Приглашения от" : "Вас пригласили в предприятие"} «{employeeInvitation.enterpriseName}»</CardDescription>
            </>
          )}
          {showInvitationDetails && query.data && (
            <CardDescription>
              {"enterpriseName" in query.data ? `Предприятие «${query.data.enterpriseName}»` : `Экосистема «${query.data.tenantName}»`}
            </CardDescription>
          )}
        </CardHeader>
        <CardContent className={accountMismatch ? "space-y-4 wrap-anywhere text-center" : "space-y-4"}>
          {!token ? (
            <>
              <FieldDescription className="text-center text-balance">Откройте исходную ссылку, которую вам отправили.</FieldDescription>
              <Link className={buttonVariants({ variant: "outline", className: "w-full" })} to="/">
                {session?.authenticated ? "В личную экосистему" : "На главную"}
              </Link>
            </>
          ) : query.isPending ? (
            <Busy />
          ) : query.error ? (
            <>
              <ErrorMessage error={query.error} />
              <Link
                className={buttonVariants({
                  variant: "outline",
                  className: "w-full",
                })}
                to="/"
              >
                На главную
              </Link>
            </>
          ) : (
            <>
              {showInvitationDetails && <div className="rounded-xl bg-muted/50 p-4 text-sm">
                <p>
                  Приглашение для <strong className={accountMismatch ? "max-sm:block" : undefined}>{query.data!.email}</strong>
                </p>
                <p className="mt-1 text-muted-foreground">
                  Действует до{" "}
                  {new Date(query.data!.expiresAt).toLocaleString("ru-RU")}
                </p>
              </div>}
              {session?.authenticated ? (
                <>
                  {!showConfirmationSummary && (
                    <FieldDescription className={accountMismatch || namingInvitation ? "justify-center text-center" : undefined}>
                      Вы вошли как {employeeInvitation ? displayName : session.email}
                    </FieldDescription>
                  )}
                  {recipientMatches ? (
                    <>
                      <ErrorMessage error={accept.error} />
                      {automaticAcceptance && !accept.isError ? <Busy text="Открываем приглашение…" /> : onboarding?.(namingInvitation, employeeInvitation?.grouped) || <Button
                        className="w-full"
                        disabled={accept.isPending}
                        onClick={() => accept.mutate()}
                      >
                        {employeeInvitation?.grouped ? "Открыть приглашения" : accept.isPending ? "Подключаем…" : automaticAcceptance ? "Повторить подключение" : "Принять приглашение"}
                      </Button>}
                    </>
                  ) : (
                    <>
                      <ErrorMessage
                        error={switchAccount.error ?? new Error("Войдите с email, указанным в приглашении.")}
                        className={accountMismatch
                          ? "flex items-center justify-center gap-2 text-center [&>div]:min-w-0 [&>div]:text-balance max-sm:[&>div]:max-w-[230px] [&>svg]:shrink-0 [&>svg]:translate-y-0"
                          : undefined}
                      />
                      <Button className="w-full" disabled={switchAccount.isPending} onClick={() => switchAccount.mutate(false)}>
                        {switchAccount.isPending ? "Переключаем аккаунт…" : "Войти другим аккаунтом"}
                      </Button>
                      {employeeInvitation && !employeeInvitation.accountCreated && !employeeInvitation.loginRequired && (
                        <Button variant="outline" className="w-full" disabled={switchAccount.isPending} onClick={() => switchAccount.mutate(true)}>
                          Создать аккаунт по приглашению
                        </Button>
                      )}
                    </>
                  )}
                </>
              ) : (
                <>
                  <a
                    className={buttonVariants({ className: "w-full" })}
                    href="/api/auth/login?signup=1&returnTo=/invite"
                  >
                    Зарегистрироваться
                  </a>
                  <a
                    className={buttonVariants({
                      variant: "outline",
                      className: "w-full",
                    })}
                    href={invitationLogin}
                  >
                    У меня уже есть аккаунт
                  </a>
                </>
              )}
            </>
          )}
        </CardContent>
      </Card>
    </FullPage>
  );
}

export function FullPage({ children, dynamicHeight = false }: { children: ReactNode; dynamicHeight?: boolean }) {
  return (
    <div className={`grid place-items-center bg-muted/35 p-4 ${dynamicHeight ? "min-h-dvh" : "min-h-svh"}`}>
      {children}
    </div>
  );
}
