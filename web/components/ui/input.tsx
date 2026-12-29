import { cn } from "@/lib/cn";
import { input } from "@/components/ui";

export function Input({ className, ...props }: React.ComponentProps<"input">) {
  return <input className={cn(input, className)} {...props} />;
}
