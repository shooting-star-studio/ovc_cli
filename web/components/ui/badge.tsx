import { Slot } from "radix-ui";
import type { ComponentProps } from "react";

export function Badge({ variant = "tag", asChild, className, ...props }: ComponentProps<"span"> & { variant?: "tag" | "chip"; asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : "span";
  return <Comp data-slot="badge" className={className ? `${variant} ${className}` : variant} {...props} />;
}
