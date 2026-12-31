// The model behind ovc-ai. Two wire formats cover most providers: OpenAI's chat completions
// (OpenAI, Gemini, OpenRouter, Ollama, LM Studio, vLLM, ...) and Anthropic's messages.

import Anthropic from "@anthropic-ai/sdk";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

export type AiProvider = "openai" | "anthropic" | "gemini";
export const AI_PROVIDERS: readonly AiProvider[] = ["openai", "anthropic", "gemini"];

/** Gemini speaks OpenAI's format at this URL; its own API isn't needed. */
export const GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/openai";

/** How hard the model thinks. Unset = the model's default; not every model takes every level. */
export type AiEffort = "low" | "medium" | "high" | "xhigh" | "max";
/** OpenAI's reasoning_effort (Gemini's too) stops at high; Anthropic's effort goes to max. */
export const EFFORTS: Record<AiProvider, readonly AiEffort[]> = {
  openai: ["low", "medium", "high"],
  gemini: ["low", "medium", "high"],
  anthropic: ["low", "medium", "high", "xhigh", "max"],
};

export type AiConfig = {
  provider: AiProvider;
  model: string;
  effort?: AiEffort;
  /** unset = the provider's own API */
  baseUrl?: string;
  /** local servers (Ollama, LM Studio) need none */
  apiKey?: string;
};

/** ovc-ai's configuration from the environment; null (off) until a model and a key or base URL are set. */
export function readAiConfig(env: Record<string, string | undefined> = process.env): AiConfig | null {
  const provider = env.OVC_AI_PROVIDER || "openai";
  if (!AI_PROVIDERS.includes(provider as AiProvider)) {
    console.error(`ovc-ai is off: OVC_AI_PROVIDER must be one of ${AI_PROVIDERS.join(", ")}, not "${provider}"`);
    return null;
  }
  const baseUrl = env.OVC_AI_BASE_URL?.replace(/\/+$/, "") || undefined;
  const apiKey = env.OVC_AI_API_KEY || undefined;
  const model = env.OVC_AI_MODEL || (provider === "anthropic" ? "claude-opus-5-6" : "");
  if (!model || !(apiKey || baseUrl)) return null;
  return { provider: provider as AiProvider, model, baseUrl, apiKey };
}

/** The URL requests go to when no base URL is set. */
export function defaultBaseUrl(provider: AiProvider): string {
  return provider === "anthropic" ? "https://api.anthropic.com" : provider === "gemini" ? GEMINI_URL : "https://api.openai.com/v1";
}

/** Checks a base URL typed by a user: http(s) only, no trailing slash; "" = the provider's own API. */
export function cleanBaseUrl(value: unknown): string | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string" || value.length > 500) throw new Error("baseUrl: a URL of at most 500 characters");
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error("baseUrl: not a valid URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("baseUrl: must start with http:// or https://");
  if (url.username || url.password) throw new Error("baseUrl: put the key in the API key field, not in the URL");
  return url.toString().replace(/\/+$/, "");
}

function isPrivateIp(ip: string): boolean {
  const v4 = ip.startsWith("::ffff:") ? ip.slice(7) : ip;
  if (isIP(v4) === 4) {
    const [a, b] = v4.split(".").map(Number) as [number, number];
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168) || a >= 224;
  }
  const x = ip.toLowerCase();
  return x === "::" || x === "::1" || /^f[cd]/.test(x) || /^fe[89ab]/.test(x);
}

/**
 * A base URL typed by a repository owner makes this server send requests there. Unless
 * OVC_AI_ALLOW_PRIVATE_URLS=1 (a local Ollama in development), it must not point inside the network.
 */
export async function checkPublicUrl(baseUrl: string | undefined, env: Record<string, string | undefined> = process.env) {
  if (!baseUrl || env.OVC_AI_ALLOW_PRIVATE_URLS === "1") return;
  const host = new URL(baseUrl).hostname.replace(/^\[|\]$/g, "");
  const ips = isIP(host) ? [host] : (await lookup(host, { all: true }).catch(() => [])).map((a) => a.address);
  if (!ips.length) throw new Error(`can't resolve ${host}`);
  if (ips.some(isPrivateIp)) throw new Error(`${host} is a private address; this server only calls public AI providers`);
}

/** The models a provider offers, from its GET /models; sorted by id. */
export async function listModels(config: Omit<AiConfig, "model">): Promise<string[]> {
  await checkPublicUrl(config.baseUrl);
  const anthropic = config.provider === "anthropic";
  const base = config.baseUrl ?? defaultBaseUrl(config.provider);
  const url = anthropic ? `${base}/v1/models?limit=1000` : `${base}/models`;
  const headers: Record<string, string> = anthropic
    ? { "anthropic-version": "2023-06-01", ...(config.apiKey ? { "x-api-key": config.apiKey } : {}) }
    : config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {};
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(15_000), redirect: "error" });
  if (!res.ok) throw new Error(`the AI provider answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const data = (await res.json().catch(() => null)) as { data?: { id?: unknown }[]; models?: { name?: unknown }[] } | null;
  // OpenAI-style { data: [{ id }] }; Ollama's native { models: [{ name }] } as a fallback
  const ids = [...(data?.data ?? []).map((m) => m.id), ...(data?.models ?? []).map((m) => m.name)]
    // Gemini lists "models/gemini-…"; chat takes the bare name
    .map((id) => (typeof id === "string" ? id.replace(/^models\//, "") : id));
  const models = [...new Set(ids.filter((id): id is string => typeof id === "string" && id.length > 0))];
  if (!models.length) throw new Error("the AI provider listed no models");
  return models.sort();
}

export type ToolSpec = { name: string; description: string; parameters: { type: "object"; properties: Record<string, unknown>; required: string[] } };
export type ToolCall = { id: string; name: string; input: unknown };
export type ToolResult = { id: string; content: string; isError?: boolean };
export type Turn = { calls: ToolCall[]; text: string; inputTokens: number; outputTokens: number };

/** One conversation. `send` takes the results of the last turn's calls, or a follow-up message. */
export type Chat = { send(next?: ToolResult[] | string): Promise<Turn> };

/** Local models can take minutes for one answer. */
const TIMEOUT_MS = 10 * 60_000;

export function startChat(config: AiConfig, system: string, user: string, tools: ToolSpec[]): Chat {
  return config.provider === "anthropic" ? anthropicChat(config, system, user, tools) : openaiChat(config, system, user, tools);
}

function openaiChat(config: AiConfig, system: string, user: string, tools: ToolSpec[]): Chat {
  const url = `${config.baseUrl ?? defaultBaseUrl(config.provider)}/chat/completions`;
  const messages: unknown[] = [
    { role: "system", content: system },
    { role: "user", content: user },
  ];

  async function post(body: string): Promise<any> {
    for (let attempt = 0; ; attempt++) {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {}) },
        body,
        signal: AbortSignal.timeout(TIMEOUT_MS),
        redirect: "error",
      });
      if (res.ok) return res.json();
      if (attempt < 2 && (res.status === 429 || res.status >= 500)) {
        await Bun.sleep(1000 * 2 ** attempt);
        continue;
      }
      throw new Error(`the AI provider answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
    }
  }

  return {
    async send(next) {
      if (typeof next === "string") messages.push({ role: "user", content: next });
      else for (const r of next ?? []) messages.push({ role: "tool", tool_call_id: r.id, content: r.content });
      const data = await post(
        JSON.stringify({
          model: config.model,
          messages,
          tools: tools.map((t) => ({ type: "function", function: t })),
          ...(config.effort ? { reasoning_effort: config.effort } : {}),
        }),
      );
      const message = data.choices?.[0]?.message;
      if (!message) throw new Error("the AI provider sent no message");
      if (data.choices[0].finish_reason === "length") throw new Error("the model ran out of output tokens");
      messages.push(message);
      const calls = (message.tool_calls ?? []).map((c: any) => {
        let input: unknown = null;
        try {
          input = JSON.parse(c.function.arguments || "{}");
        } catch {} // the tool reports the bad arguments back to the model
        return { id: c.id, name: c.function.name, input };
      });
      return {
        calls,
        text: typeof message.content === "string" ? message.content : "",
        inputTokens: data.usage?.prompt_tokens ?? 0,
        outputTokens: data.usage?.completion_tokens ?? 0,
      };
    },
  };
}

function anthropicChat(config: AiConfig, system: string, user: string, tools: ToolSpec[]): Chat {
  const client = new Anthropic({ apiKey: config.apiKey ?? "none", baseURL: config.baseUrl, timeout: TIMEOUT_MS });
  const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: user }];
  // Server-side refusal fallback exists on Anthropic's own API only; gateways reject the field.
  const fallback = !config.baseUrl && /^claude-(opus-5|sonnet-5-[56]|fable-5-[12])/.test(config.model);

  return {
    async send(next) {
      if (typeof next === "string") messages.push({ role: "user", content: next });
      else if (next) {
        messages.push({
          role: "user",
          content: next.map((r) => ({ type: "tool_result" as const, tool_use_id: r.id, content: r.content, is_error: r.isError })),
        });
      }
      const res = await client.beta.messages.create({
        model: config.model,
        max_tokens: 16_000,
        system,
        messages,
        tools: tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters })),
        ...(config.effort ? { output_config: { effort: config.effort } } : {}),
        ...(fallback ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
      });
      if (res.stop_reason === "refusal") throw new Error("the model declined to review these changes");
      if (res.stop_reason === "max_tokens") throw new Error("the model ran out of output tokens");
      // the whole content goes back, thinking blocks included
      messages.push({ role: "assistant", content: res.content });
      return {
        calls: res.content.flatMap((b) => (b.type === "tool_use" ? [{ id: b.id, name: b.name, input: b.input }] : [])),
        text: res.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("\n"),
        inputTokens: res.usage.input_tokens,
        outputTokens: res.usage.output_tokens,
      };
    },
  };
}
