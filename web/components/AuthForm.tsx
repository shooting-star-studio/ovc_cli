"use client";

import Link from "next/link";
import { useState } from "react";
import { useForm, type Resolver } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Card, ErrorText } from "./ui";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "./ui/form";

const USERNAME_RE = /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/;

const loginSchema = z.object({
  username: z.string().min(1, "Username or email is required"),
  password: z.string().min(1, "Password is required"),
});

const signupSchema = z
  .object({
    username: z.string().regex(USERNAME_RE, "Lowercase letters, digits and '-', 1–39 characters"),
    email: z.string().min(1, "Email is required").email("Enter a valid email"),
    password: z.string().min(8, "Password must be at least 8 characters"),
    confirm: z.string().min(1, "Confirm your password"),
  })
  .refine((data) => data.password === data.confirm, { message: "Passwords do not match", path: ["confirm"] });

/** Superset of login/signup fields; the unused mode's keys are simply never rendered or sent. */
type FormValues = z.infer<typeof signupSchema>;

/** Login and signup form. Posts JSON to /api/auth/{login,signup}, which set the session cookie. */
export function AuthForm({ mode, next }: { mode: "login" | "signup"; next: string }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const signup = mode === "signup";

  // `mode` is fixed for the lifetime of this component (set by the page that renders it), so
  // picking the schema once here is safe — it never needs to change after mount.
  const form = useForm<FormValues>({
    // loginSchema only declares username/password; zod ignores the extra email/confirm keys at
    // runtime (not a `strict()` schema), but its inferred type doesn't structurally match
    // FormValues, so the cast goes through `unknown` the way TS's own error suggests.
    resolver: zodResolver(signup ? signupSchema : loginSchema) as unknown as Resolver<FormValues>,
    defaultValues: { username: "", email: "", password: "", confirm: "" },
  });

  async function post(body: Record<string, string>) {
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/auth/${mode}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const resBody = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(resBody.error ?? `Request failed (${res.status})`);
      // Full navigation so every Server Component re-renders with the new cookie.
      window.location.assign(next);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  const onSubmit = form.handleSubmit((v) =>
    post(signup ? { username: v.username, email: v.email, password: v.password } : { username: v.username, password: v.password }),
  );

  return (
    <Card className="space-y-5">
      <div>
        <h1 className="text-lg font-bold">{signup ? "Create your account" : "Sign in to ovc"}</h1>
        <p className="text-xs text-slate-400 mt-1">
          {signup ? "Then create an access token for the ovc CLI." : "Use your ovc username and password."}
        </p>
      </div>
      <Form {...form}>
        {/* noValidate: validation runs through react-hook-form + zod below, not the browser's
            native constraint checks (which would otherwise block submit on type="email" before
            our FormMessage ever renders). `required` stays on each input as the accessibility
            signal for assistive tech; noValidate stops it from also blocking submission. */}
        <form onSubmit={onSubmit} noValidate className="space-y-3">
          <FormField
            control={form.control}
            name="username"
            render={({ field }) => (
              <FormItem>
                <FormLabel>{signup ? "Username" : "Username or email"}</FormLabel>
                <FormControl>
                  <Input required autoComplete="username" autoFocus {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          {signup && (
            <FormField
              control={form.control}
              name="email"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Email</FormLabel>
                  <FormControl>
                    <Input type="email" required autoComplete="email" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          )}
          <FormField
            control={form.control}
            name="password"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Password</FormLabel>
                <FormControl>
                  <Input type="password" required autoComplete={signup ? "new-password" : "current-password"} {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          {signup && (
            <FormField
              control={form.control}
              name="confirm"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Confirm password</FormLabel>
                  <FormControl>
                    <Input type="password" required autoComplete="new-password" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          )}
          <ErrorText>{error}</ErrorText>
          <Button type="submit" disabled={busy} className="w-full py-2">
            {busy ? "Please wait…" : signup ? "Create account" : "Sign in"}
          </Button>
        </form>
      </Form>
      <p className="text-xs text-slate-400 text-center">
        {signup ? (
          <>
            Already have an account?{" "}
            <Link href="/login" className="text-sky-400 hover:underline">
              Sign in
            </Link>
          </>
        ) : (
          <>
            New to ovc?{" "}
            <Link href="/signup" className="text-sky-400 hover:underline">
              Create an account
            </Link>
          </>
        )}
      </p>
    </Card>
  );
}
