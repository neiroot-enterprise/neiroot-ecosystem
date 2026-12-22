export function AssignmentSummary({ departmentName, positionName }: {
  departmentName?: string;
  positionName?: string;
}) {
  return (
    <dl className="grid grid-cols-[5rem_minmax(0,1fr)] gap-x-2 gap-y-1 text-sm">
      <dt className="text-muted-foreground">Отдел:</dt>
      <dd className="wrap-anywhere">{departmentName ?? "Без отдела"}</dd>
      <dt className="text-muted-foreground">Должность:</dt>
      <dd className="wrap-anywhere">{positionName ?? "Без должности"}</dd>
    </dl>
  );
}
