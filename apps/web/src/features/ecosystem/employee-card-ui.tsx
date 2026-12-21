import { SheetFooter } from "@/shared/ui/sheet";
import type { ComponentProps, ReactNode } from "react";
import { Button } from "@/shared/ui/button";
import { cn } from "@/shared/lib/utils";
import "./employee-sheet.css";
import { EmployeeTooltip } from "./employee-tooltip";

// Original base-nova default sizing, scoped to existing employee cards.
export const employeeCardButtonSize =
  "h-8 gap-1.5 px-2.5 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2";

export const assignmentPencilClassName =
  "size-7 rounded-md text-primary hover:bg-accent hover:text-primary dark:hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-[15px]";

export const employeeRemoveButtonClassName = cn(
  assignmentPencilClassName,
  "px-0 text-muted-foreground hover:text-destructive hover:bg-destructive/10 dark:hover:bg-destructive/10",
);

export function EmployeeRemoveIcon() {
  return (
    <svg aria-hidden="true" className="size-4!" viewBox="0 0 16 16" fill="currentColor">
      {/* A single silhouette avoids seams where two strokes overlap. */}
      <path d="M4.7 3.3 8 6.6l3.3-3.3a1 1 0 0 1 1.4 1.4L9.4 8l3.3 3.3a1 1 0 0 1-1.4 1.4L8 9.4l-3.3 3.3a1 1 0 0 1-1.4-1.4L6.6 8 3.3 4.7a1 1 0 0 1 1.4-1.4Z" />
    </svg>
  );
}

export const employeeSheetContentClassName =
  "employee-sheet bg-card duration-(--sheet-motion-duration) ease-(--sheet-motion-easing) motion-reduce:duration-0 data-[side=right]:w-full data-[side=right]:sm:max-w-[383px]";

export function AssignmentFooter({ children, notice }: { children: ReactNode; notice?: ReactNode }) {
  return (
    <SheetFooter className="mx-4 mt-auto shrink-0 gap-3 bg-card px-0 pt-0 pb-4">
      {notice}
      <div className="grid grid-cols-2 gap-2 border-t pt-4 [&>button]:h-auto [&>button]:min-h-8 [&>button]:min-w-0 [&>button]:whitespace-normal">
        {children}
      </div>
    </SheetFooter>
  );
}

export function EmployeeCardButton({ className, title, tooltipSide, ...props }: ComponentProps<typeof Button> & { tooltipSide?: "right" | "bottom" }) {
  const button = <Button {...props} size="default" className={cn(employeeCardButtonSize, className)} />;
  return title ? <EmployeeTooltip label={title} side={tooltipSide}>{button}</EmployeeTooltip> : button;
}
