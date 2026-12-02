import { Link, useLocation } from "react-router-dom";
import { Tabs, TabsList, TabsTrigger } from "@/shared/ui/tabs";

const enterprisesPath = "/ecosystem/businesses";
export const departmentsPath = "/ecosystem/businesses/departments";

const tabs = [
  { path: enterprisesPath, label: "Список предприятий" },
  { path: departmentsPath, label: "Отделы" },
];

export function EnterpriseDirectoryTabs() {
  const { pathname } = useLocation();
  const active = pathname.replace(/\/$/, "") === departmentsPath ? departmentsPath : enterprisesPath;

  return (
    <Tabs value={active} render={<nav aria-label="Вложенные разделы" />}>
      <TabsList
        aria-label="Разделы предприятий"
        className="max-w-full not-dark:bg-[color-mix(in_srgb,var(--muted)_96%,var(--foreground))]"
      >
        {tabs.map(({ path, label }) => (
          <TabsTrigger
            key={path}
            value={path}
            nativeButton={false}
            className="data-active:bg-sidebar-accent! data-active:text-sidebar-accent-foreground!"
            render={<Link to={path} aria-current={active === path ? "page" : undefined} />}
          >
            {label}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
}
