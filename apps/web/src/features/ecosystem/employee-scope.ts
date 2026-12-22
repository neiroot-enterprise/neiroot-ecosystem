import type { Tenant } from "@/shared/api/client";

export type EmployeeScope = Tenant & { version?: "v2"; archived?: boolean; subject?: string; canHire?: boolean };

export function employeeAPI(scope: Pick<EmployeeScope, "id" | "version">) {
  return scope.version === "v2"
    ? `/api/v2/enterprises/${scope.id}/employees`
    : `/api/v1/tenants/${scope.id}/employees`;
}

export function employeePage(scope: EmployeeScope) {
  return scope.version === "v2" ? enterpriseEmployeesPage(scope.id) : "/ecosystem/employees";
}

export function enterpriseEmployeesPage(enterpriseId: string) {
  return `/ecosystem/businesses/${enterpriseId}/employees`;
}
