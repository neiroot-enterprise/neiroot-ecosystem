import type { QueryClient } from "@tanstack/react-query";

export const workspaceAssignmentKey = ["workspace-employee-assignments"] as const;

// Only signal a change. Each tab reloads its own authorized, filtered results.
const channels = new WeakMap<QueryClient, BroadcastChannel>();

export function subscribeToEmployeeListChanges(client: QueryClient) {
  function refresh() {
    void client.invalidateQueries({ queryKey: ["employees"] });
  }
  if (typeof BroadcastChannel === "undefined") {
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }
  const channel = new BroadcastChannel("neiroot-employee-lists");
  channels.set(client, channel);
  channel.onmessage = event => {
    if (event.data === "changed") refresh();
  };
  return () => {
    channels.delete(client);
    channel.close();
  };
}

export async function refreshEmployeeAssignmentViews(client: QueryClient, ...enterpriseIds: string[]) {
  channels.get(client)?.postMessage("changed");
  await Promise.all([
    refreshEmployeeCards(client, ...enterpriseIds),
    client.invalidateQueries({ queryKey: workspaceAssignmentKey }),
  ]);
}

export async function refreshEmployeeCards(client: QueryClient, ...enterpriseIds: string[]) {
  await Promise.all([
    client.invalidateQueries({ queryKey: ["work-notifications"] }),
    client.invalidateQueries({ queryKey: ["work-history"] }),
    client.invalidateQueries({ queryKey: ["employee"] }),
    client.invalidateQueries({ queryKey: ["employees", "directory"] }),
    ...enterpriseIds.map(id => client.invalidateQueries({ queryKey: ["employees", id] })),
  ]);
}
