import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuthForm } from "@/components/AuthForm";
import { signedIn } from "@/lib/api";
import { publicApiUrl } from "@/lib/config";

export const metadata: Metadata = { title: "Sign up" };
// The CLI commands shown use OVC_INSTALL_URL, read at request time.
export const dynamic = "force-dynamic";

export default async function SignupPage() {
  if (await signedIn()) redirect("/dashboard");
  return <AuthForm mode="signup" next="/dashboard" api={publicApiUrl()} />;
}
