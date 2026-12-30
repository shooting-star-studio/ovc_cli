import { Slot } from "radix-ui";
import type { ComponentProps } from "react";

const VARIANT = { outline: "pill", fill: "pill fill", danger: "pill danger" };

export function Button({ variant = "outline", size, asChild, className, ...props }: ComponentProps<"button"> & { variant?: keyof typeof VARIANT; size?: "sm"; asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : "button";
  return <Comp data-slot="button" type={asChild ? undefined : "button"} className={[VARIANT[variant], size, className].filter(Boolean).join(" ")} {...props} />;
}
