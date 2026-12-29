import { cn } from "@/lib/cn";
import { btn } from "@/components/ui";

export function Button({
  className,
  variant = "primary",
  ...props
}: React.ComponentProps<"button"> & { variant?: keyof typeof btn }) {
  return <button className={cn(btn[variant], className)} {...props} />;
}
