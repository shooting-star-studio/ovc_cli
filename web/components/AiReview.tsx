"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger } from "@/components/ui/select";
import { repoApiPath, request } from "@/lib/client";
import type { AiProvider, AiSettingsReply } from "@/lib/types";

/** Runs a change, shows its error, and reloads the page's data. */
function useAction() {
  const router = useRouter();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      router.refresh();
      setBusy(false);
    }
  }
  return { error, busy, run };
}

const PROVIDERS: { value: AiProvider; label: string; hint: string }[] = [
  { value: "openai", label: "OpenAI format", hint: "OpenAI, OpenRouter, Groq, Ollama, LM Studio, vLLM… Empty URL = https://api.openai.com/v1" },
  { value: "anthropic", label: "Anthropic format", hint: "Anthropic or a compatible gateway. Empty URL = https://api.anthropic.com" },
];

export function AiSettings({ owner, repo, settings }: { owner: string; repo: string; settings: AiSettingsReply }) {
  const { error, busy, run } = useAction();
  const { enabled, configured, model, provider, source, canManage, serverModel } = settings;
  const path = `${repoApiPath(owner, repo)}/ovc-ai`;
  return (
    <>
      <div className="flat form">
        <b>ovc-ai code review</b>
        <p className="dim sm">
          ovc-ai reviews each new pull request and comments on it. It can read this repository&apos;s files and sends the changes to the
          model below. It never merges or changes code.
        </p>
        {configured ? (
          <p className="sm">
            Model: <code>{model}</code> ({provider} format, {source === "repo" ? "this repository's own" : "the server's default"})
          </p>
        ) : (
          <p className="err">No model is set. Choose one below.</p>
        )}
        <p className="sm">
          Reviews are <b>{enabled ? "on" : "off"}</b> for this repository.
        </p>
        {error && <p className="err" role="alert">{error}</p>}
        {canManage ? (
          <div className="row">
            <Button variant={enabled ? "danger" : "fill"} disabled={busy} onClick={() => run(() => request("PUT", path, { enabled: !enabled }))}>
              {enabled ? "Turn off" : "Turn on"}
            </Button>
          </div>
        ) : (
          <small>Only an owner can change this.</small>
        )}
      </div>
      {canManage && <AiModelForm key={`${provider}|${model}|${settings.baseUrl}|${settings.hasKey}`} path={path} settings={settings} />}
      {canManage && source === "repo" && serverModel && (
        <p className="dim sm">
          The server&apos;s default is <code>{serverModel.model}</code>.{" "}
          <button type="button" className="link" disabled={busy} onClick={() => run(() => request("PUT", path, { model: null }))}>
            Use it instead
          </button>
        </p>
      )}
    </>
  );
}

/** Provider, base URL and API key, then a model picked from the provider's list (or typed). */
function AiModelForm({ path, settings }: { path: string; settings: AiSettingsReply }) {
  const { error, busy, run } = useAction();
  const own = settings.source === "repo";
  const [provider, setProvider] = useState<AiProvider>((own && settings.provider) || "openai");
  const [baseUrl, setBaseUrl] = useState(own ? (settings.baseUrl ?? "") : "");
  const [apiKey, setApiKey] = useState("");
  const [model, setModel] = useState(own ? (settings.model ?? "") : "");
  const [models, setModels] = useState<string[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [loading, setLoading] = useState(false);
  // the saved key is kept only while the provider and URL stay the same (the server checks too)
  const keySaved = own && settings.hasKey && provider === settings.provider && baseUrl.trim().replace(/\/+$/, "") === (settings.baseUrl ?? "");
  const hint = PROVIDERS.find((p) => p.value === provider)!.hint;

  async function loadModels() {
    setLoading(true);
    setLoadError("");
    try {
      const r = await request<{ models: string[] }>("POST", `${path}/models`, { provider, baseUrl, ...(apiKey ? { apiKey } : {}) });
      setModels(r.models);
      if (!r.models.includes(model)) setModel(r.models[0] ?? "");
    } catch (err) {
      setModels(null);
      setLoadError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  function save(e: React.FormEvent) {
    e.preventDefault();
    run(() => request("PUT", path, { model: { provider, baseUrl, model, ...(apiKey ? { apiKey } : {}) } }));
  }

  const changeSource = (fn: () => void) => {
    fn();
    setModels(null); // the list belongs to the old provider or URL
  };

  return (
    <form className="flat form" onSubmit={save}>
      <b>Model</b>
      <p className="dim sm">Use your own provider and key for this repository. The key is stored encrypted and never shown again.</p>
      <label>
        API format
        <Select value={provider} onValueChange={(v) => changeSource(() => setProvider(v as AiProvider))}>
          <SelectTrigger className="sel" aria-label="API format" />
          <SelectContent>
            {PROVIDERS.map((p) => (
              <SelectItem key={p.value} value={p.value}>
                {p.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <small>{hint}</small>
      </label>
      <label>
        Base URL
        <Input
          type="url"
          value={baseUrl}
          onChange={(e) => changeSource(() => setBaseUrl(e.target.value))}
          placeholder={provider === "anthropic" ? "https://api.anthropic.com" : "https://openrouter.ai/api/v1"}
          maxLength={500}
        />
      </label>
      <label>
        API key
        <Input
          type="password"
          autoComplete="off"
          value={apiKey}
          onChange={(e) => setApiKey(e.target.value)}
          placeholder={keySaved ? "Saved. Type a new key to replace it" : "sk-…"}
          maxLength={1000}
        />
        <small>Leave empty for a local server that needs none.</small>
      </label>
      <label>
        Model
        <div className="row">
          {models ? (
            <Select value={model} onValueChange={setModel}>
              <SelectTrigger className="sel" aria-label="Model" />
              <SelectContent>
                {models.map((m) => (
                  <SelectItem key={m} value={m}>
                    {m}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <Input value={model} onChange={(e) => setModel(e.target.value)} placeholder="gpt-5.1, claude-opus-5-6, qwen3:8b…" maxLength={200} required />
          )}
          <Button type="button" disabled={loading} onClick={loadModels}>
            {loading ? "Loading…" : models ? "Reload" : "Load models"}
          </Button>
          {models && (
            <Button type="button" onClick={() => setModels(null)}>
              Type a name
            </Button>
          )}
        </div>
        {loadError && <small className="err">{loadError}</small>}
      </label>
      {error && <p className="err" role="alert">{error}</p>}
      <div className="row">
        <Button type="submit" variant="fill" disabled={busy || !model.trim()}>
          {busy ? "Saving…" : "Save model"}
        </Button>
      </div>
    </form>
  );
}
