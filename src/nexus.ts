/**
 * Fireworks Nexus over its OpenAI-compatible chat completions API. The
 * default model is `auto` (Nexus Auto), which picks a model per request and
 * runs on Ultra-fast endpoints once Fireworks enables them on the account. A
 * Nexus key refuses pinned open-weight ids; with a Fireworks platform key,
 * NEXUS_MODEL can pin one such as the Ultra-fast router below.
 * Docs: https://docs.fireworks.ai/nexus/auto
 */

export const NEXUS_BASE_URL = "https://api.fireworks.ai/inference/v1";
export const NEXUS_AUTO = "auto";
export const ULTRA_FAST_MODEL =
  "accounts/fireworks/routers/deepseek-v4p1-flash-1017-ultrafast";

export interface ChatMessage {
  readonly role: "system" | "user" | "assistant";
  readonly content: string;
}

export interface NexusConfig {
  readonly apiKey: string;
  readonly model?: string;
  readonly baseUrl?: string;
  readonly fetch?: typeof fetch;
  readonly now?: () => number;
}

export type StreamEvent =
  | { readonly type: "text"; readonly text: string }
  | {
      readonly type: "done";
      /** The model that served the request, as Nexus reports it. */
      readonly model: string;
      readonly outputTokens: number | null;
      readonly inputTokens: number | null;
      readonly firstTokenMs: number | null;
      readonly totalMs: number;
    };

export class NexusError extends Error {
  constructor(
    message: string,
    readonly status = 502,
  ) {
    super(message);
  }
}

export function nexusFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): NexusConfig | null {
  const apiKey = env.NEXUS_API_KEY?.trim();
  if (!apiKey) return null;
  return {
    apiKey,
    model: env.NEXUS_MODEL?.trim() || NEXUS_AUTO,
    baseUrl: env.NEXUS_BASE_URL?.trim() || NEXUS_BASE_URL,
  };
}

/** Stream one chat completion, yielding text deltas and a final summary. */
export async function* streamChat(
  config: NexusConfig,
  messages: readonly ChatMessage[],
  options: {
    readonly maxTokens?: number;
    readonly temperature?: number;
    readonly signal?: AbortSignal;
  } = {},
): AsyncGenerator<StreamEvent> {
  const now = config.now ?? Date.now;
  const started = now();
  const doFetch = config.fetch ?? fetch;
  const model = config.model ?? NEXUS_AUTO;
  const response = await doFetch(
    `${config.baseUrl ?? NEXUS_BASE_URL}/chat/completions`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${config.apiKey}`,
        "content-type": "application/json",
        accept: "text/event-stream",
      },
      body: JSON.stringify({
        model,
        messages,
        stream: true,
        stream_options: { include_usage: true },
        max_tokens: options.maxTokens ?? 4096,
        temperature: options.temperature ?? 0.2,
      }),
      signal: options.signal ?? AbortSignal.timeout(120_000),
    },
  );
  if (!response.ok || !response.body) {
    const detail = await response.text().catch(() => "");
    if (response.status === 403 && /only available on Nexus/iu.test(detail)) {
      throw new NexusError(
        "This key is a Fireworks platform key. Nexus Auto needs a Nexus account key: sign up at https://nexus.fireworks.ai, create a key there and set NEXUS_API_KEY.",
        403,
      );
    }
    if (response.status === 403 && /Nexus plan includes the Nexus router/iu.test(detail)) {
      throw new NexusError(
        `A Nexus key accepts only the Nexus router. Set NEXUS_MODEL=auto (it uses Ultra-fast once Fireworks enables it on your account), or use a Fireworks platform key to pin "${model}".`,
        403,
      );
    }
    throw new NexusError(
      `Nexus answered ${response.status}${detail ? `: ${detail.slice(0, 300)}` : ""}`,
      response.status === 429 ? 429 : 502,
    );
  }
  let served = model;
  let firstTokenMs: number | null = null;
  let inputTokens: number | null = null;
  let outputTokens: number | null = null;
  let buffer = "";
  const decoder = new TextDecoder();
  const reader = response.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let newline = buffer.indexOf("\n");
    while (newline >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      newline = buffer.indexOf("\n");
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (data === "[DONE]") continue;
      let chunk: {
        model?: string;
        choices?: { delta?: { content?: string | null } }[];
        usage?: { prompt_tokens?: number; completion_tokens?: number } | null;
      };
      try {
        chunk = JSON.parse(data);
      } catch {
        continue;
      }
      if (typeof chunk.model === "string" && chunk.model) served = chunk.model;
      if (chunk.usage) {
        inputTokens = chunk.usage.prompt_tokens ?? inputTokens;
        outputTokens = chunk.usage.completion_tokens ?? outputTokens;
      }
      const text = chunk.choices?.[0]?.delta?.content;
      if (text) {
        firstTokenMs ??= now() - started;
        yield { type: "text", text };
      }
    }
  }
  yield {
    type: "done",
    model: served,
    inputTokens,
    outputTokens,
    firstTokenMs,
    totalMs: now() - started,
  };
}

/** Collect a whole completion. */
export async function complete(
  config: NexusConfig,
  messages: readonly ChatMessage[],
  options: Parameters<typeof streamChat>[2] = {},
): Promise<{ text: string; done: Extract<StreamEvent, { type: "done" }> }> {
  let text = "";
  for await (const event of streamChat(config, messages, options)) {
    if (event.type === "text") text += event.text;
    else return { text, done: event };
  }
  throw new NexusError("Nexus closed the stream early.");
}
