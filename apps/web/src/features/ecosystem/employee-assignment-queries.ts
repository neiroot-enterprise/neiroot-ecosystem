import type { QueryClient } from "@tanstack/react-query";

export const workspaceAssignmentKey = ["workspace-employee-assignments"] as const;

export async function refreshEmployeeAssignmentViews(client: QueryClient, ...enterpriseIds: string[]) {
  await Promise.all([
    client.invalidateQueries({ queryKey: ["work-history"] }),
    client.invalidateQueries({ queryKey: workspaceAssignmentKey }),
    client.invalidateQueries({ queryKey: ["employee"] }),
    client.invalidateQueries({ queryKey: ["employees", "directory"] }),
    ...enterpriseIds.map(id => client.invalidateQueries({ queryKey: ["employees", id] })),
  ]);
}
