"use client";

import { Dialog as Primitive } from "radix-ui";
import type { ComponentProps } from "react";
import { appRoot } from "./portal";

export const Dialog = Primitive.Root;
export const DialogTrigger = Primitive.Trigger;
export const DialogClose = Primitive.Close;
export const DialogTitle = Primitive.Title;

export function DialogContent(props: ComponentProps<typeof Primitive.Content>) {
  return (
    <Primitive.Portal container={appRoot()}>
      <Primitive.Overlay data-slot="dialog-overlay" className="overlay" />
      <Primitive.Content data-slot="dialog-content" aria-describedby={undefined} {...props} />
    </Primitive.Portal>
  );
}
