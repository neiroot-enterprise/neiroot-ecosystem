import { ArchiveRestore, Pencil, Plus, TextCursorInput } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { EmployeeTooltip } from "./employee-tooltip";

function ArchiveDown() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <rect width="20" height="5" x="2" y="3" rx="1" />
      <path d="M4 8v11q0 2 2 2h2m12-13v11q0 2-2 2h-2M12 12v9m-3-3 3 3 3-3" />
    </svg>
  );
}
const icons = { create: Plus, edit: Pencil, update: TextCursorInput, archive: ArchiveDown, restore: ArchiveRestore };

export function CatalogActionButton({ action, label, disabled, onClick }: {
  action: keyof typeof icons;
  label: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  const Icon = icons[action];
  return (
    <EmployeeTooltip side="bottom" label={label}>
      <Button
        type="button"
        variant={action === "create" ? "outline" : "ghost"}
        size="icon-sm"
        className="[&_svg]:size-5"
        aria-label={label}
        disabled={disabled}
        onClick={onClick}
      >
        <Icon />
      </Button>
    </EmployeeTooltip>
  );
}
