import { roleNames } from "@/shared/api/client";
import { Badge } from "@/shared/ui/badge";
import type { EmployeeRow } from "./employee-directory";

export function RoleBadge({ role }: { role: EmployeeRow["role"] }) {
  if (!role) return null;
  return (
    <Badge variant="secondary" className="bg-sky-50 text-sky-700 dark:bg-sky-950 dark:text-sky-300">
      {roleNames[role]}
    </Badge>
  );
}
