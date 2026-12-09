import { api, type Employee, type EmployeeList } from "@/shared/api/client";
import type { components } from "@/shared/api/schema.gen";

export type DirectoryEnterprise = components["schemas"]["PersonalEnterprise"];
export type EmployeeDirectory = {
  subject: string;
  enterprises: DirectoryEnterprise[];
};

export type EmployeeRow = Employee & {
  cardEnterpriseId?: string;
  enterprises?: components["schemas"]["EmployeeDirectoryEnterprise"][];
};

export type EmployeeDirectoryPage = { items: EmployeeRow[]; total: number };

export function employeesQuery(path: string, search: string, limit: number, offset: number, signal: AbortSignal) {
  const params = new URLSearchParams({ search, limit: String(limit), offset: String(offset) });
  return api<EmployeeList>(`${path}?${params}`, { signal });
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
  const page = await api<components["schemas"]["EmployeeDirectoryPage"]>(`/api/v2/me/employees?${params}`, { signal });
  return {
    total: page.total,
    items: page.items.map(({ employee, cardEnterpriseId, enterprises }) => ({ ...employee, cardEnterpriseId, enterprises })),
  };
}
