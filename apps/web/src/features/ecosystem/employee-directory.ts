import { api } from "@/shared/api/client";
import type { components } from "@/shared/api/schema.gen";

export type DirectoryEnterprise = components["schemas"]["PersonalEnterprise"];
export type EmployeeDirectory = {
  subject: string;
  enterprises: DirectoryEnterprise[];
};

export type EmployeeRow = components["schemas"]["VisibleEmployee"] & {
  places?: components["schemas"]["WorkPlace"][];
  cardEnterpriseId?: string;
  enterprises?: components["schemas"]["EmployeeDirectoryEnterprise"][];
};

export type EmployeeDirectoryPage = { items: EmployeeRow[]; total: number; categoryTotal?: number };

export function employeesQuery(path: string, search: string, limit: number, offset: number, signal: AbortSignal, dismissed = false) {
  const params = new URLSearchParams({ search, limit: String(limit), offset: String(offset) });
  if (dismissed) params.set("status", "dismissed");
  return api<EmployeeDirectoryPage>(`${path}?${params}`, { signal });
}

export async function listEmployeeDirectory(
  enterpriseId: string | undefined,
  search: string,
  limit: number,
  offset: number,
  signal: AbortSignal,
  dismissed = false,
): Promise<EmployeeDirectoryPage> {
  const params = new URLSearchParams({ search, limit: String(limit), offset: String(offset) });
  if (dismissed) params.set("status", "dismissed");
  if (enterpriseId) params.set("enterpriseId", enterpriseId);
  const page = await api<components["schemas"]["WorkDirectoryPage"]>(`/api/v2/me/employees?${params}`, { signal });
  return {
    total: page.total,
    categoryTotal: page.categoryTotal,
    items: page.items.map(({ employee, places, cardEnterpriseId, enterprises }) => {
      if (!employee) throw new Error("Не удалось прочитать карточку сотрудника.");
      return { ...employee, places, cardEnterpriseId, enterprises };
    }),
  };
}
