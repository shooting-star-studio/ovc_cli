import type { Metadata } from "next";
import { AuthForm } from "@/components/AuthForm";
import { publicApiUrl } from "@/lib/config";

export const metadata: Metadata = { title: "Sign up" };
// The CLI commands shown use OVC_INSTALL_URL, read at request time.
export const dynamic = "force-dynamic";

export default function SignupPage() {
  return <AuthForm mode="signup" next="/dashboard" api={publicApiUrl()} />;
}
