import type { Metadata } from "next";
import { TokensManager } from "@/components/TokensManager";
import { api } from "@/lib/api";
import { publicApiUrl } from "@/lib/config";

export const metadata: Metadata = { title: "Access tokens" };

export default async function TokensPage() {
  const [tokens, repos] = await Promise.all([api.tokens(), api.repos()]);
  return <TokensManager tokens={tokens} repos={repos} apiUrl={publicApiUrl()} now={Date.now()} />;
}
