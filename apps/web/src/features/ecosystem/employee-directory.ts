import { api } from "@/shared/api/client";
import type { components } from "@/shared/api/schema.gen";

export type DirectoryEnterprise = components["schemas"]["PersonalEnterprise"];
export type EmployeeDirectory = {
  subject: string;
  enterprises: DirectoryEnterprise[];
};

export type EmployeeRow = components["schemas"]["VisibleEmployee"] & {
  cardEnterpriseId?: string;
  enterprises?: components["schemas"]["EmployeeDirectoryEnterprise"][];
};

export type EmployeeDirectoryPage = { items: EmployeeRow[]; total: number; categoryTotal?: number };

export function employeesQuery(path: string, search: string, limit: number, offset: number, signal: AbortSignal) {
  const params = new URLSearchParams({ search, limit: String(limit), offset: String(offset) });
  return api<EmployeeDirectoryPage>(`${path}?${params}`, { signal });
}

export async function listEmployeeDirectory(
  enterpriseId: string | undefined,
  search: string,
  limit: number,
  offset: number,
  signal: AbortSignal,
): Promise<EmployeeDirectoryPage> {
  const params = new URLSearchParams({ search, limit: String(limit), offset: String(offset) });
  if (enterpriseId) params.set("enterpriseId", enterpriseId);
  const page = await api<components["schemas"]["WorkDirectoryPage"]>(`/api/v2/me/employees?${params}`, { signal });
  return {
    total: page.total,
    categoryTotal: page.categoryTotal,
    items: page.items.map(({ employee, cardEnterpriseId, enterprises }) => {
      if (!employee) throw new Error("Не удалось прочитать карточку сотрудника.");
      return { ...employee, cardEnterpriseId, enterprises };
    }),
  };
}
