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
