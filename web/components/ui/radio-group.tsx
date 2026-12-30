"use client";

import { RadioGroup as Primitive } from "radix-ui";
import type { ComponentProps } from "react";

export const RadioGroup = Primitive.Root;

export function RadioGroupItem(props: ComponentProps<typeof Primitive.Item>) {
  return (
    <Primitive.Item data-slot="radio-group-item" className="radio" {...props}>
      <Primitive.Indicator />
    </Primitive.Item>
  );
}
