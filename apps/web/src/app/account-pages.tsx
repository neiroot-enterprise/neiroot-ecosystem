import { WorkHistory } from "@/features/ecosystem/work-history";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/shared/ui/tabs";
import { Bell } from "lucide-react";
import type { Session } from "@/shared/api/client";
import { formatPhone } from "@/shared/lib/phone";
import { ProfileAvatarEditor } from "@/features/ecosystem/profile-avatar-editor";
import { Avatar, AvatarFallback } from "@/shared/ui/avatar";
import { Card, CardContent } from "@/shared/ui/card";
import { initials, PersonCardHeader, PersonalDataCard, PersonalDataField, PersonalDataValue } from "@/shared/ui/person-card";

export const profilePath = "/account/profile";
export const notificationsPath = "/account/notifications";

export function ProfilePage({ account, historySubject }: {
  historySubject?: string;
  account: Pick<Extract<Session, { authenticated: true }>, "fullName" | "lastName" | "firstName" | "phone" | "email">;
}) {
  const name = account.fullName.trim() || "Профиль";
  const hasNameParts = Boolean(account.lastName?.trim() || account.firstName?.trim());

  const personal = (
    <PersonalDataCard hideHeading={!!historySubject}>
      <dl className="min-w-0 space-y-2">
        {hasNameParts ? (
          <>
            <PersonalDataField label="Фамилия"><PersonalDataValue value={account.lastName} /></PersonalDataField>
            <PersonalDataField label="Имя"><PersonalDataValue value={account.firstName} /></PersonalDataField>
          </>
        ) : (
          <PersonalDataField label="ФИО"><PersonalDataValue value={account.fullName} /></PersonalDataField>
        )}
      </dl>
      <dl className="min-w-0 space-y-2">
        <PersonalDataField label="Телефон">
          <PersonalDataValue value={account.phone ? formatPhone(account.phone) : undefined} />
        </PersonalDataField>
        <PersonalDataField label="Email"><PersonalDataValue value={account.email} /></PersonalDataField>
      </dl>
    </PersonalDataCard>
  );

  return (
    <section aria-label="Профиль" className="mx-auto max-w-3xl space-y-5">
      <PersonCardHeader className="py-3" name={name} avatar={
        <ProfileAvatarEditor fallback={
          <Avatar size="lg" className="data-[size=lg]:size-12" aria-hidden="true">
            <AvatarFallback className="bg-primary/10 text-primary">{initials(name)}</AvatarFallback>
          </Avatar>
        } />
      } />
      {historySubject ? <Tabs defaultValue="data" className="gap-3">
        <TabsList aria-label="Профиль">
          <TabsTrigger value="data">Личные данные</TabsTrigger>
          <TabsTrigger value="work">История работы</TabsTrigger>
        </TabsList>
        <TabsContent value="data">{personal}</TabsContent>
        <TabsContent value="work"><WorkHistory key={historySubject} subject={historySubject} /></TabsContent>
      </Tabs> : personal}
    </section>
  );
}

export function NotificationsPage() {
  return (
    <section className="min-w-0 space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight md:text-3xl">Уведомления</h1>
        <p className="mt-1 text-sm text-muted-foreground">События, связанные с вашей учётной записью</p>
      </div>
      <Card className="max-w-xl">
        <CardContent className="flex items-center gap-3 py-2">
          <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground">
            <Bell aria-hidden="true" className="size-5" />
          </span>
          <p className="text-sm text-muted-foreground">Лента уведомлений пока недоступна.</p>
        </CardContent>
      </Card>
    </section>
  );
}
