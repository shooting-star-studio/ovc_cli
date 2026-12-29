"use client";

import { cloneElement, createContext, isValidElement, useContext, useId, type ReactElement } from "react";
import {
  Controller,
  FormProvider,
  useFormState,
  type ControllerProps,
  type FieldPath,
  type FieldValues,
} from "react-hook-form";
import { Label } from "./label";

export const Form = FormProvider;

const FormFieldContext = createContext<{ name: string } | null>(null);
const FormItemContext = createContext<{ id: string } | null>(null);

export function FormField<TValues extends FieldValues, TName extends FieldPath<TValues>>(
  props: ControllerProps<TValues, TName>,
) {
  return (
    <FormFieldContext.Provider value={{ name: props.name }}>
      <Controller {...props} />
    </FormFieldContext.Provider>
  );
}

function useFormFieldIds() {
  const fieldCtx = useContext(FormFieldContext);
  const itemCtx = useContext(FormItemContext);
  if (!fieldCtx || !itemCtx) throw new Error("Form primitives must be used inside <FormField>/<FormItem>");
  const { errors } = useFormState({ name: fieldCtx.name });
  return {
    error: errors[fieldCtx.name],
    formItemId: `${itemCtx.id}-item`,
    formMessageId: `${itemCtx.id}-message`,
  };
}

export function FormItem({ className, ...props }: React.ComponentProps<"div">) {
  const id = useId();
  return (
    <FormItemContext.Provider value={{ id }}>
      <div className={`space-y-1 ${className ?? ""}`} {...props} />
    </FormItemContext.Provider>
  );
}

export function FormLabel(props: React.ComponentProps<typeof Label>) {
  const { formItemId } = useFormFieldIds();
  return <Label htmlFor={formItemId} {...props} />;
}

export function FormControl({ children }: { children: ReactElement<Record<string, unknown>> }) {
  const { error, formItemId, formMessageId } = useFormFieldIds();
  if (!isValidElement(children)) return children;
  // FormControl wraps exactly one input element; clone rather than add a wrapping DOM node,
  // so the shadcn <FormControl><Input/></FormControl> pattern needs no extra prop plumbing.
  return cloneElement(children, {
    id: formItemId,
    "aria-invalid": !!error,
    "aria-describedby": error ? formMessageId : undefined,
  });
}

export function FormMessage({ className }: { className?: string }) {
  const { error, formMessageId } = useFormFieldIds();
  const message = error?.message ? String(error.message) : null;
  if (!message) return null;
  return (
    <p id={formMessageId} className={`text-xs text-rose-400 ${className ?? ""}`}>
      {message}
    </p>
  );
}
