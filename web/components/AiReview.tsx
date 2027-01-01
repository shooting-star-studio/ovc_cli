"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger } from "@/components/ui/select";
import { repoApiPath, request } from "@/lib/client";
import type { AiEffort, AiProvider, AiSettingsReply } from "@/lib/types";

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
/** As the server takes them: OpenAI's and Gemini's reasoning_effort stops at high. */
const EFFORTS: Record<AiProvider, AiEffort[]> = {
  openai: ["low", "medium", "high"],
  gemini: ["low", "medium", "high"],
  anthropic: ["low", "medium", "high", "xhigh", "max"],
};
type Effort = AiEffort | "default";
const EFFORT_LABEL: Record<Effort, string> = {
  default: "Model default",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra high",
  max: "Max",
};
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
            {settings.effort ? `, ${EFFORT_LABEL[settings.effort].toLowerCase()} effort` : ""}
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
  // the saved model is choosable before the list loads
  const [models, setModels] = useState<string[] | null>(own && settings.model ? [settings.model] : null);
  const [effort, setEffort] = useState<Effort>((own && settings.effort) || "default");
  const [loadError, setLoadError] = useState("");
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  // the saved key is kept only while the provider and URL stay the same (the server checks too)
  const keySaved = own && settings.hasKey && provider === settings.provider && baseUrl.trim().replace(/\/+$/, "") === (settings.baseUrl ?? "");
  const info = PROVIDERS.find((p) => p.value === provider)!;

  async function loadModels() {
    setLoading(true);
    setLoadError("");
    try {
      const r = await request<{ models: string[] }>("POST", `${path}/models`, { provider, baseUrl, ...(apiKey ? { apiKey } : {}) });
      setModels(r.models);
      setLoaded(true);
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
    run(() =>
      request("PUT", path, {
        model: { provider, baseUrl, model, ...(effort !== "default" ? { effort } : {}), ...(apiKey ? { apiKey } : {}) },
      }),
    );
  }

  const changeSource = (fn: () => void) => {
    fn();
    // the list belongs to the old provider or URL
    setModels(null);
    setLoaded(false);
    setModel("");
    setEffort("default");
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
          {models?.length ? (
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
            <span className="dim sm">Load the provider&apos;s models to choose one.</span>
          )}
          <Button type="button" disabled={loading} onClick={loadModels}>
            {loading ? "Loading…" : loaded ? "Reload" : "Load models"}
          </Button>
        </div>
        {loadError && <small className="err">{loadError}</small>}
      </label>
      {models?.length ? (
        <label>
          Effort
          <Select value={effort} onValueChange={(v) => setEffort(v as Effort)}>
            <SelectTrigger className="sel" aria-label="Effort" />
            <SelectContent>
              {(["default", ...EFFORTS[provider]] as Effort[]).map((e) => (
                <SelectItem key={e} value={e}>
                  {EFFORT_LABEL[e]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <small>How long the model thinks before it answers. Higher finds more but costs more and takes longer. Models without reasoning ignore it or reject it.</small>
        </label>
      ) : null}
      {error && <p className="err" role="alert">{error}</p>}
      <div className="row">
        <Button type="submit" variant="fill" disabled={busy || !model}>
          {busy ? "Saving…" : settings.enabled ? "Save model" : "Save and turn on reviews"}
        </Button>
      </div>
    </form>
  );
}
