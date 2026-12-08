import { cva, type VariantProps } from "class-variance-authority";
import type { ReactNode } from "react";

import { cn } from "~/lib/utils";

const actionSlotVariants = cva("inline-flex shrink-0 items-center justify-center", {
  defaultVariants: {
    size: "icon-micro",
  },
  variants: {
    size: {
      "icon-micro": "size-5",
      "icon-xs": "size-7 sm:size-6",
    },
  },
});

export function ActionSlot({
  children,
  className,
  size,
}: {
  children?: ReactNode;
  className?: string;
} & VariantProps<typeof actionSlotVariants>) {
  const empty = children === null || children === undefined || children === false;
  return (
    <span
      data-slot="action-slot"
      aria-hidden={empty || undefined}
      inert={empty || undefined}
      className={cn(actionSlotVariants({ size }), empty && "pointer-events-none", className)}
    >
      {empty ? null : children}
    </span>
  );
}
