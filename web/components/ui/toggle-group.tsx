"use client";

import { ToggleGroup as Primitive } from "radix-ui";
import type { ComponentProps } from "react";

/** Single choice that can't be cleared: clicking the pressed item keeps it. */
export function ToggleGroup({ onValueChange, ...props }: Omit<ComponentProps<typeof Primitive.Root>, "type" | "value" | "defaultValue" | "onValueChange"> & { value: string; onValueChange: (v: string) => void }) {
  return <Primitive.Root data-slot="toggle-group" type="single" onValueChange={(v: string) => v && onValueChange(v)} {...props} />;
}

export const ToggleGroupItem = Primitive.Item;
