import type { components } from "@/shared/api/schema.gen";

export type Permission = components["schemas"]["WorkPermission"];
export type Kind = "departments" | "positions";
export type CatalogObject = { id: string; name: string; archived: boolean };
export const permissions: Record<Permission, string> = {
  hire: "Создание и приглашение сотрудников",
  assign_enterprise: "Управление назначениями в предприятии",
  dismiss: "Увольнение сотрудников",
  assign_branch: "Управление назначениями в отделе и подотделах",
  edit_departments: "Создание и переименование подотделов",
  move_departments: "Перемещение и изменение порядка подотделов",
};
export const groups: Permission[][] = [
  ["hire", "assign_enterprise", "dismiss"],
  ["assign_branch", "edit_departments", "move_departments"],
];
export function policyPath(enterprise: string, kind: Kind, object?: string) {
  const params = new URLSearchParams({ enterprise, kind });
  if (object) params.set("object", object);
  return "/settings/access?" + params;
}
export type ReturnCard = {
  path: string;
  enterprise: string;
  scroll: number;
  expanded: string[];
  directorySearch?: string;
};
