import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuthForm } from "@/components/AuthForm";
import { signedIn } from "@/lib/api";
import { publicApiUrl } from "@/lib/config";
import { safeNext } from "@/lib/next-path";

export const metadata: Metadata = { title: "Log in" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const next = safeNext((await searchParams).next);
  if (await signedIn()) redirect(next);
  return <AuthForm mode="login" next={next} api={publicApiUrl()} />;
}
