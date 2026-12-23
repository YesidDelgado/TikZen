/** Proveedores de IA intercambiables. Cada uno guarda su clave cifrada y el modelo elegido; solo uno está activo. */
import { createAnthropic } from "@ai-sdk/anthropic";
import { createDeepSeek } from "@ai-sdk/deepseek";
import { createGoogle } from "@ai-sdk/google";
import { createMistral } from "@ai-sdk/mistral";
import { createOpenAI } from "@ai-sdk/openai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { APICallError, generateText, tool, type LanguageModel } from "ai";
import { z } from "zod";
import type { AiState, ProviderInfo } from "../../shared/types.ts";
import type { Db, Secrets } from "../db.ts";
import { AppError, errorText } from "../errors.ts";

type Kind = "openai" | "anthropic" | "google" | "deepseek" | "mistral" | "compatible";
type Provider = { id: string; name: string; kind: Kind; hint: string; keyUrl: string | null; url: string; needsKey: boolean; needsUrl?: boolean; local?: boolean };

export const PROVIDERS: Provider[] = [
  { id: "anthropic", name: "Claude", kind: "anthropic", hint: "Anthropic", keyUrl: "https://console.anthropic.com/settings/keys", url: "https://api.anthropic.com/v1", needsKey: true },
  { id: "openai", name: "ChatGPT", kind: "openai", hint: "OpenAI", keyUrl: "https://platform.openai.com/api-keys", url: "https://api.openai.com/v1", needsKey: true },
  { id: "google", name: "Gemini", kind: "google", hint: "Google AI Studio", keyUrl: "https://aistudio.google.com/apikey", url: "https://generativelanguage.googleapis.com/v1beta", needsKey: true },
  { id: "deepseek", name: "DeepSeek", kind: "deepseek", hint: "DeepSeek", keyUrl: "https://platform.deepseek.com/api_keys", url: "https://api.deepseek.com", needsKey: true },
  { id: "mistral", name: "Mistral", kind: "mistral", hint: "Mistral AI", keyUrl: "https://console.mistral.ai/api-keys", url: "https://api.mistral.ai/v1", needsKey: true },
  { id: "xai", name: "Grok", kind: "compatible", hint: "xAI", keyUrl: "https://console.x.ai", url: "https://api.x.ai/v1", needsKey: true },
  { id: "groq", name: "Groq", kind: "compatible", hint: "Modelos abiertos, muy rápido", keyUrl: "https://console.groq.com/keys", url: "https://api.groq.com/openai/v1", needsKey: true },
  { id: "openrouter", name: "OpenRouter", kind: "compatible", hint: "Muchos modelos con una sola clave", keyUrl: "https://openrouter.ai/settings/keys", url: "https://openrouter.ai/api/v1", needsKey: true },
  { id: "ollama", name: "Ollama", kind: "compatible", hint: "En tu equipo, sin clave", keyUrl: null, url: "http://127.0.0.1:11434/v1", needsKey: false, local: true },
  { id: "otro", name: "Otro compatible", kind: "compatible", hint: "Cualquier servicio con API estilo OpenAI", keyUrl: null, url: "", needsKey: false, needsUrl: true },
];

type Saved = { model: string | null; url: string | null };
const secretName = (id: string) => "ia." + id;

/** https en cualquier parte; http solo en este equipo o en la red privada, para no enviar claves en claro. */
export function checkBaseUrl(raw: string): string {
  if (!URL.canParse(raw.trim())) throw new AppError("La dirección del servicio no es válida.");
  const url = new URL(raw.trim());
  const priv = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && priv)) throw new AppError("Usa una dirección https (http solo vale en tu equipo o red local).");
  if (url.username || url.password) throw new AppError("La dirección no debe llevar usuario ni clave.");
  return (url.origin + url.pathname).replace(/\/+$/, "");
}

/** Traduce los errores del proveedor a algo accionable. */
export function aiErrorText(e: unknown): string {
  const cause = e instanceof Error && "lastError" in e ? (e as { lastError: unknown }).lastError : e;
  if (APICallError.isInstance(cause)) {
    const s = cause.statusCode;
    const detail = cause.message.replace(/\s+/g, " ").slice(0, 200);
    if (s === 401 || s === 403) return "El proveedor de IA rechazó la clave. Revísala en Conexiones.";
    if (s === 402) return "La cuenta del proveedor de IA no tiene saldo.";
    if (s === 404) return "El modelo elegido no existe o tu cuenta no tiene acceso. Elige otro en Conexiones.";
    if (s === 429) return "El proveedor de IA llegó a su límite de uso o no tiene saldo. " + detail;
    if (s && s >= 500) return "El proveedor de IA tiene problemas en este momento. Intenta de nuevo.";
    if (s === undefined) return "No se pudo llegar al proveedor de IA. Revisa la conexión" + (/127\.0\.0\.1|localhost/.test(cause.url) ? " y que el programa local esté abierto." : ".");
    return "El proveedor de IA rechazó la solicitud: " + detail;
  }
  if (e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError")) return "El proveedor de IA tardó demasiado.";
  return "No se pudo usar la IA: " + errorText(e).slice(0, 200);
}

export function createAi(db: Db, secrets: Secrets) {
  const find = (id: string): Provider => {
    const p = PROVIDERS.find((x) => x.id === id);
    if (!p) throw new AppError("Ese proveedor no existe.", 404);
    return p;
  };
  const savedAll = () => db.getSetting<Record<string, Saved>>("ia.proveedores") ?? {};
  const saved = (id: string): Saved => savedAll()[id] ?? { model: null, url: null };
  const urlOf = (p: Provider) => (p.needsUrl || p.local ? (saved(p.id).url ?? p.url) : p.url);
  const activeId = () => db.getSetting<string>("ia.activa");

  const info = (p: Provider): ProviderInfo => {
    const s = saved(p.id);
    const hasKey = secrets.get(secretName(p.id)) !== null;
    return {
      id: p.id,
      name: p.name,
      hint: p.hint,
      keyUrl: p.keyUrl,
      needsKey: p.needsKey,
      needsUrl: Boolean(p.needsUrl),
      local: Boolean(p.local),
      baseUrl: p.needsUrl || p.local ? urlOf(p) || null : null,
      model: s.model,
      hasKey,
      ready: Boolean(s.model) && (!p.needsKey || hasKey) && Boolean(urlOf(p)),
    };
  };

  function requireReach(p: Provider): { url: string; key: string } {
    const key = secrets.get(secretName(p.id)) ?? "";
    if (p.needsKey && !key) throw new AppError("Falta la clave de " + p.name + ".");
    const url = urlOf(p);
    if (!url) throw new AppError("Falta la dirección del servicio.");
    return { url, key };
  }

  function build(p: Provider, model: string): LanguageModel {
    const { url, key } = requireReach(p);
    switch (p.kind) {
      case "openai":
        return createOpenAI({ apiKey: key })(model);
      case "anthropic":
        return createAnthropic({ apiKey: key })(model);
      case "google":
        return createGoogle({ apiKey: key })(model);
      case "deepseek":
        return createDeepSeek({ apiKey: key })(model);
      case "mistral":
        return createMistral({ apiKey: key })(model);
      case "compatible":
        return createOpenAICompatible({ name: p.id, baseURL: url, ...(key ? { apiKey: key } : {}) })(model);
    }
  }

  async function models(id: string): Promise<string[]> {
    const p = find(id);
    const { url, key } = requireReach(p);
    const headers: Record<string, string> = { accept: "application/json" };
    if (p.kind === "anthropic") Object.assign(headers, { "x-api-key": key, "anthropic-version": "2023-06-01" });
    else if (p.kind === "google") headers["x-goog-api-key"] = key;
    else if (key) headers.authorization = "Bearer " + key;
    const query = p.kind === "anthropic" ? "?limit=100" : p.kind === "google" ? "?pageSize=200" : "";
    let res: Response;
    try {
      res = await fetch(url + "/models" + query, { headers, redirect: "error", signal: AbortSignal.timeout(20_000) });
    } catch {
      throw new AppError(p.local ? "No encontré " + p.name + " abierto en " + url + "." : "No se pudo llegar a " + p.name + ". Revisa tu conexión.", 502);
    }
    if (res.status === 401 || res.status === 403 || (p.kind === "google" && res.status === 400)) throw new AppError(p.name + " rechazó la clave.", 400);
    if (!res.ok) throw new AppError(p.name + " respondió con un error (" + res.status + ").", 502);
    const body = (await res.json()) as { data?: Record<string, unknown>[]; models?: Record<string, unknown>[] };
    let list = (body.data ?? body.models ?? []) as Record<string, unknown>[];
    if (p.kind === "google") list = list.filter((m) => (m.supportedGenerationMethods as string[] | undefined)?.includes("generateContent"));
    if (p.kind === "mistral") list = list.filter((m) => (m.capabilities as { completion_chat?: boolean } | undefined)?.completion_chat !== false);
    let ids = list.map((m) => String(m.id ?? m.name ?? "").replace(/^models\//, "")).filter(Boolean);
    if (p.kind === "openai") ids = ids.filter((m) => /^(gpt|chatgpt|o\d)/.test(m) && !/(audio|image|tts|transcribe|realtime|embedding|moderation|instruct|search)/.test(m));
    // Anthropic ya los entrega del más nuevo al más antiguo.
    return p.kind === "anthropic" ? ids : [...new Set(ids)].sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
  }

  return {
    state: (): AiState => ({ active: activeId(), providers: PROVIDERS.map(info) }),
    active(): { provider: string; model: string } | null {
      const id = activeId();
      if (!id) return null;
      const i = info(find(id));
      return i.ready ? { provider: i.name, model: i.model! } : null;
    },
    current(): { id: string; kind: Kind; name: string; model: LanguageModel } {
      const id = activeId();
      if (!id) throw new AppError("Conecta una IA primero, en Conexiones.", 409);
      const p = find(id);
      const s = saved(id);
      if (!s.model) throw new AppError("Elige un modelo de " + p.name + " en Conexiones.", 409);
      return { id: p.id, kind: p.kind, name: p.name, model: build(p, s.model) };
    },
    save(id: string, input: { key?: string; model?: string | null; url?: string | null }) {
      const p = find(id);
      const next = { ...saved(id) };
      if (input.url !== undefined && (p.needsUrl || p.local)) {
        const url = input.url?.trim() ? checkBaseUrl(input.url) : null;
        // La clave se dio para otra dirección: no se envía a una distinta sin volver a escribirla.
        if (url !== next.url && !input.key?.trim()) secrets.delete(secretName(id));
        next.url = url;
      }
      if (input.key?.trim()) {
        const key = input.key.trim();
        if (!/^[!-~]{8,500}$/.test(key)) throw new AppError("Esa clave no parece válida.");
        secrets.set(secretName(id), key);
        db.audit("yo", "Guardó la clave de " + p.name);
      }
      if (input.model !== undefined) next.model = input.model?.trim() || null;
      db.setSetting("ia.proveedores", { ...savedAll(), [id]: next });
      if (!activeId() && info(p).ready) db.setSetting("ia.activa", id);
    },
    activate(id: string) {
      const i = info(find(id));
      if (!i.ready) throw new AppError("Termina de configurar " + i.name + " antes de usarlo.");
      db.setSetting("ia.activa", id);
      db.audit("yo", "Eligió la IA " + i.name, i.model ?? "");
    },
    forget(id: string) {
      const p = find(id);
      secrets.delete(secretName(id));
      const all = savedAll();
      delete all[id];
      db.setSetting("ia.proveedores", all);
      if (activeId() === id) db.setSetting("ia.activa", null);
      db.audit("yo", "Quitó " + p.name);
    },
    models,
    /** Prueba real y barata: que responda y que sepa usar herramientas (sin eso, el asistente no puede consultar tickets). */
    async test(id: string): Promise<{ ok: boolean; tools: boolean; message: string }> {
      const p = find(id);
      const s = saved(id);
      if (!s.model) throw new AppError("Elige un modelo primero.");
      try {
        const r = await generateText({
          model: build(p, s.model),
          tools: { confirmar: tool({ description: "Confirma que la conexión funciona.", inputSchema: z.object({ ok: z.boolean() }) }) },
          prompt: "Usa la herramienta confirmar con ok=true.",
          maxRetries: 0,
          abortSignal: AbortSignal.timeout(120_000),
          ...(p.kind === "openai" ? { providerOptions: { openai: { store: false } } } : {}),
        });
        const tools = r.toolCalls.some((c) => c.toolName === "confirmar");
        return { ok: true, tools, message: tools ? "Funciona y sabe usar herramientas." : "Responde, pero no usó la herramienta de prueba: puede que no logre consultar tus tickets. Prueba otro modelo." };
      } catch (e) {
        return { ok: false, tools: false, message: aiErrorText(e) };
      }
    },
  };
}
export type Ai = ReturnType<typeof createAi>;
