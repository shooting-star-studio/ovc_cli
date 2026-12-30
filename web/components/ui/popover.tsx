"use client";

import { Popover as Primitive } from "radix-ui";
import type { ComponentProps } from "react";
import { appRoot } from "./portal";

export const Popover = Primitive.Root;
export const PopoverTrigger = Primitive.Trigger;

export function PopoverContent(props: ComponentProps<typeof Primitive.Content>) {
  return (
    <Primitive.Portal container={appRoot()}>
      <Primitive.Content data-slot="popover-content" align="end" sideOffset={8} {...props} />
    </Primitive.Portal>
  );
}
