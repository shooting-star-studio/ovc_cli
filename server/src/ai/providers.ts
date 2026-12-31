// The model behind ovc-ai. Two wire formats cover most providers: OpenAI's chat completions
// (OpenAI, OpenRouter, Ollama, LM Studio, vLLM, ...) and Anthropic's messages.

import Anthropic from "@anthropic-ai/sdk";

export type AiConfig = {
  provider: "openai" | "anthropic";
  model: string;
  /** unset = the provider's own API */
  baseUrl?: string;
  /** local servers (Ollama, LM Studio) need none */
  apiKey?: string;
};

/** ovc-ai's configuration from the environment; null (off) until a model and a key or base URL are set. */
export function readAiConfig(env: Record<string, string | undefined> = process.env): AiConfig | null {
  const provider = env.OVC_AI_PROVIDER || "openai";
  if (provider !== "openai" && provider !== "anthropic") {
    console.error(`ovc-ai is off: OVC_AI_PROVIDER must be "openai" or "anthropic", not "${provider}"`);
    return null;
  }
  const baseUrl = env.OVC_AI_BASE_URL?.replace(/\/+$/, "") || undefined;
  const apiKey = env.OVC_AI_API_KEY || undefined;
  const model = env.OVC_AI_MODEL || (provider === "anthropic" ? "claude-opus-5-6" : "");
  if (!model || !(apiKey || baseUrl)) return null;
  return { provider, model, baseUrl, apiKey };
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
  const url = `${config.baseUrl ?? "https://api.openai.com/v1"}/chat/completions`;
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
        JSON.stringify({ model: config.model, messages, tools: tools.map((t) => ({ type: "function", function: t })) }),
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
