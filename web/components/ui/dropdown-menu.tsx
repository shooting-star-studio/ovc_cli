"use client";

import { DropdownMenu as Primitive } from "radix-ui";
import type { ComponentProps } from "react";
import { appRoot } from "./portal";

export const DropdownMenu = Primitive.Root;
export const DropdownMenuTrigger = Primitive.Trigger;
export const DropdownMenuItem = Primitive.Item;
export const DropdownMenuSeparator = Primitive.Separator;

export function DropdownMenuContent(props: ComponentProps<typeof Primitive.Content>) {
  return (
    <Primitive.Portal container={appRoot()}>
      <Primitive.Content data-slot="dropdown-menu-content" align="end" sideOffset={8} {...props} />
    </Primitive.Portal>
  );
}
