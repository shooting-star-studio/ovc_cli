import type { ComponentProps } from "react";

const join = (a: string, b?: string) => (b ? `${a} ${b}` : a);

export function Card({ className, ...props }: ComponentProps<"div">) {
  return <div data-slot="card" className={join("card", className)} {...props} />;
}

export function CardContent({ className, ...props }: ComponentProps<"div">) {
  return <div data-slot="card-content" className={join("in", className)} {...props} />;
}
