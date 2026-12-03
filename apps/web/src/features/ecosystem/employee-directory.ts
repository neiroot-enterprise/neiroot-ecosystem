import { APIError, api, canManage, type Employee, type EmployeeList } from "@/shared/api/client";
import type { components } from "@/shared/api/schema.gen";
import { employeeAPI } from "./employee-scope";

export type DirectoryEnterprise = components["schemas"]["PersonalEnterprise"];
export type EmployeeDirectory = {
  subject: string;
  enterprises: DirectoryEnterprise[];
};

export type EmployeeRow = Employee & {
  enterprise?: Pick<DirectoryEnterprise, "id" | "name">;
};

export type EmployeeDirectoryPage = { items: EmployeeRow[]; total: number };

const queryPageSize = 100;

export function employeesQuery(path: string, search: string, limit: number, offset: number, signal: AbortSignal) {
  const params = new URLSearchParams({ search, limit: String(limit), offset: String(offset) });
  return api<EmployeeList>(`${path}?${params}`, { signal });
}

async function ownCard(path: string, search: string, signal: AbortSignal) {
  const access = await api<components["schemas"]["EnterpriseEmployeeAccess"]>(`${path}/access`, { signal });
  if (!access.employeeId) return [];
  const card = await api<Employee>(`${path}/${access.employeeId}`, { signal });
  const term = search.toLowerCase();
  return [card].filter(({ fullName, email, phone }) =>
    [fullName, email, phone].some(value => value.toLowerCase().includes(term)));
}

async function enterprisePage(
  enterprise: DirectoryEnterprise,
  search: string,
  limit: number,
  offset: number,
  signal: AbortSignal,
): Promise<EmployeeDirectoryPage> {
  const path = employeeAPI({ id: enterprise.id, version: "v2" });
  const items = (cards: Employee[]): EmployeeRow[] => cards.map(card => ({
    ...card, enterprise: { id: enterprise.id, name: enterprise.name },
  }));

  try {
    if (canManage(enterprise.role)) {
      try {
        const first = await employeesQuery(path, search, Math.min(limit, queryPageSize), offset, signal);
        const cards = first.items;
        // Core caps each page at 100. Read only the prefix needed to merge the current page.
        while (cards.length < limit && offset + cards.length < first.total) {
          const next = await employeesQuery(
            path, search, Math.min(limit - cards.length, queryPageSize), offset + cards.length, signal);
          if (!next.items.length) break;
          cards.push(...next.items);
        }
        return { items: items(cards), total: first.total };
      } catch (error) {
        if (!(error instanceof APIError && error.code === "forbidden")) throw error;
      }
    }
    const cards = await ownCard(path, search, signal);
    return { items: offset === 0 ? items(cards) : [], total: cards.length };
  } catch (error) {
    // Participation in the cabinet can lag behind a server-side loss of access.
    if (error instanceof APIError && ["enterprise_forbidden", "enterprise_not_found", "employee_not_found"].includes(error.code)) {
      return { items: [], total: 0 };
    }
    throw error;
  }
}

function compareCreatedAt(a: EmployeeRow, b: EmployeeRow) {
  const milliseconds = Date.parse(b.createdAt) - Date.parse(a.createdAt);
  if (milliseconds) return milliseconds;
  const fraction = (value: string) => Number(value.match(/\.(\d+)/)?.[1].padEnd(9, "0") ?? 0);
  return fraction(b.createdAt) - fraction(a.createdAt)
    || b.id.localeCompare(a.id)
    || (a.enterprise?.id ?? "").localeCompare(b.enterprise?.id ?? "");
}

export async function listEmployeeDirectory(
  enterprises: DirectoryEnterprise[],
  search: string,
  limit: number,
  offset: number,
  signal: AbortSignal,
): Promise<EmployeeDirectoryPage> {
  if (enterprises.length === 1) {
    return enterprisePage(enterprises[0], search, limit, offset, signal);
  }
  const pages = await Promise.all(enterprises.map(enterprise =>
    enterprisePage(enterprise, search, offset + limit, 0, signal)));
  return {
    items: pages.flatMap(page => page.items).sort(compareCreatedAt).slice(offset, offset + limit),
    total: pages.reduce((total, page) => total + page.total, 0),
  };
}
