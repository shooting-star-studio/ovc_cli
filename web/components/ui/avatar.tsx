"use client";

import { Avatar as Primitive } from "radix-ui";
import type { ComponentProps } from "react";

export function Avatar(props: ComponentProps<typeof Primitive.Root>) {
  return <Primitive.Root data-slot="avatar" {...props} />;
}

export const AvatarFallback = Primitive.Fallback;
