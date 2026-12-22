import { useCallback } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/shared/api/client";
import type { components } from "@/shared/api/schema.gen";
import { employeeAPI } from "./employee-scope";
import { HistoryButton } from "./work-history";
import { WorkAssignmentEditor } from "./work-assignment-editor";

export type Workplace = components["schemas"]["WorkPlace"];

export function WorkplaceRole({ place, subject, name, onDirty }: {
  place: Workplace;
  subject?: string;
  name: string;
  onDirty: (enterprise: string, dirty: boolean) => void;
}) {
  const { enterpriseId, employeeId, role } = place;
  const scope = { version: "v2" as const, id: enterpriseId };
  const enabled = place.period?.state === "open" && place.allowedActions?.includes("addAssignment");
  const access = useQuery({
    queryKey: ["employee-access", subject, enterpriseId],
    queryFn: ({ signal }) =>
      api<components["schemas"]["EnterpriseEmployeeAccess"]>(employeeAPI(scope) + "/access", { signal }),
    enabled: !!enabled,
  });
  const report = useCallback((dirty: boolean) => onDirty(enterpriseId, dirty), [enterpriseId, onDirty]);
  const actor = access.data;
  if (!actor && !place.allowedActions?.includes("viewHistory")) return null;
  return (
    <div className="ml-auto flex shrink-0 items-center gap-px">
      {actor && <WorkAssignmentEditor
        key={employeeId}
        place={place}
        name={name}
        tenant={{ ...scope, subject, name: actor.name, role: actor.role, archived: actor.archived }}
        canEditRole={!access.error && actor.role === "owner" && actor.employeeId !== employeeId &&
          (role === "admin" || role === "user")}
        onDirty={report}
      />}
      <HistoryButton place={place} name={name} subject={subject} />
    </div>
  );
}
