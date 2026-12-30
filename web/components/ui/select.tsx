"use client";

import { Select as Primitive } from "radix-ui";
import type { ComponentProps } from "react";
import { appRoot } from "./portal";

export const Select = Primitive.Root;

export function SelectTrigger({ className, ...props }: ComponentProps<typeof Primitive.Trigger>) {
  return (
    <Primitive.Trigger data-slot="select-trigger" className={`trig ${className ?? ""}`} {...props}>
      <Primitive.Value />
      <Primitive.Icon className="trig-chev" />
    </Primitive.Trigger>
  );
}

export function SelectContent({ children, ...props }: ComponentProps<typeof Primitive.Content>) {
  return (
    <Primitive.Portal container={appRoot()}>
      <Primitive.Content data-slot="select-content" className="options" position="popper" sideOffset={6} {...props}>
        <Primitive.Viewport>{children}</Primitive.Viewport>
      </Primitive.Content>
    </Primitive.Portal>
  );
}

export function SelectItem({ children, ...props }: ComponentProps<typeof Primitive.Item>) {
  return (
    <Primitive.Item data-slot="select-item" {...props}>
      <Primitive.ItemText>{children}</Primitive.ItemText>
      <Primitive.ItemIndicator>✓</Primitive.ItemIndicator>
    </Primitive.Item>
  );
}
