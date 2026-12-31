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

const PROVIDERS: { value: AiProvider; label: string; hint: string; url: string; key: string }[] = [
  { value: "openai", label: "OpenAI", hint: "OpenAI, or any compatible server: OpenRouter, Groq, Ollama, LM Studio, vLLM…", url: "https://api.openai.com/v1", key: "sk-…" },
  { value: "anthropic", label: "Anthropic", hint: "Anthropic, or a compatible gateway.", url: "https://api.anthropic.com", key: "sk-ant-…" },
  { value: "gemini", label: "Google Gemini", hint: "A key from Google AI Studio (aistudio.google.com/apikey).", url: "https://generativelanguage.googleapis.com/v1beta/openai", key: "AIza…" },
];
const providerLabel = (p: string | null) => PROVIDERS.find((x) => x.value === p)?.label ?? p;

export function AiSettings({ owner, repo, settings }: { owner: string; repo: string; settings: AiSettingsReply }) {
  const { error, busy, run } = useAction();
  const { enabled, model, provider, source, canManage, serverModel } = settings;
  const path = `${repoApiPath(owner, repo)}/ovc-ai`;
  return (
    <>
      <div className="flat form">
        <b>ovc-ai code review</b>
        <p className="dim sm">
          ovc-ai reviews each new pull request and comments on it. It can read this repository&apos;s files and sends the changes to the
          model you choose. It never merges or changes code.
        </p>
        {enabled ? (
          <p className="sm">
            Reviewing with <code>{model}</code> ({providerLabel(provider)}
            {source === "server" ? ", the server's model" : ""}).
          </p>
        ) : (
          <p className="sm">
            Off. {canManage ? "Save a model below to turn reviews on." : "An owner can choose a model to turn reviews on."}
          </p>
        )}
        {error && <p className="err" role="alert">{error}</p>}
        {canManage && (
          <div className="row">
            {serverModel && source !== "server" && (
              <Button disabled={busy} onClick={() => run(() => request("PUT", path, { model: "server" }))}>
                Use the server&apos;s model ({serverModel.model})
              </Button>
            )}
            {enabled && (
              <Button variant="danger" disabled={busy} onClick={() => run(() => request("PUT", path, { model: null }))}>
                Stop reviews
              </Button>
            )}
          </div>
        )}
      </div>
      {canManage && <AiModelForm key={`${provider}|${model}|${settings.baseUrl}|${settings.hasKey}`} path={path} settings={settings} />}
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
  const info = PROVIDERS.find((p) => p.value === provider)!;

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
        Provider
        <Select value={provider} onValueChange={(v) => changeSource(() => setProvider(v as AiProvider))}>
          <SelectTrigger className="sel" aria-label="Provider" />
          <SelectContent>
            {PROVIDERS.map((p) => (
              <SelectItem key={p.value} value={p.value}>
                {p.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <small>{info.hint}</small>
      </label>
      <label>
        Base URL
        <Input
          type="url"
          value={baseUrl}
          onChange={(e) => changeSource(() => setBaseUrl(e.target.value))}
          placeholder={info.url}
          maxLength={500}
        />
        <small>Leave empty for {info.url}</small>
      </label>
      <label>
        API key
        <Input
          type="password"
          autoComplete="off"
          value={apiKey}
          onChange={(e) => setApiKey(e.target.value)}
          placeholder={keySaved ? "Saved. Type a new key to replace it" : info.key}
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
            <Input value={model} onChange={(e) => setModel(e.target.value)} placeholder="gpt-5.1, claude-opus-5-6, gemini-3.5-flash…" maxLength={200} required />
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
          {busy ? "Saving…" : settings.enabled ? "Save model" : "Save and turn on reviews"}
        </Button>
      </div>
    </form>
  );
}
