import type { Metadata } from "next";
import { AuthForm } from "@/components/AuthForm";
import { publicApiUrl } from "@/lib/config";
import { safeNext } from "@/lib/next-path";

export const metadata: Metadata = { title: "Log in" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  return <AuthForm mode="login" next={safeNext((await searchParams).next)} api={publicApiUrl()} />;
}
