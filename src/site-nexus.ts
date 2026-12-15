import { NEXUS_BASE_URL, type NexusConfig } from "./nexus.js";
import type { SiteFinding } from "./site-evidence.js";

// Integer microdollars. Use a much higher tariff than current Fireworks
// serverless prices, with no discount for cached tokens or account credits.
// The API accepts both a prompt limit and an inclusive completion limit.
const INPUT = 512;
const OUTPUT = 64;
const INPUT_MICROS = 50;
const OUTPUT_MICROS = 200;
const CALL = INPUT * INPUT_MICROS + OUTPUT * OUTPUT_MICROS;
const MAX_CALLS = 3;
export const SEARCH_CAP = 200_000;
export const MODEL_RESERVATION = CALL * MAX_CALLS;
export const INFRA_RESERVATION = 50_000;
export const CONTINGENCY = 30_000;
export const REVIEW_VERSION = "rank-1";
export const STOP_NEXUS = "site:stop-nexus";

type Usage = { model: string; input: number; output: number; micros: number };
export type ReviewResult = { order: string[] | null; usage: Usage[]; paused: boolean };

export function canReview(config: NexusConfig | null): config is NexusConfig {
  return !!config?.apiKey && (config.model ?? "auto") === "auto"
    && (config.baseUrl ?? NEXUS_BASE_URL) === NEXUS_BASE_URL
    && MODEL_RESERVATION + INFRA_RESERVATION + CONTINGENCY <= SEARCH_CAP;
}

const rank = { high: 0, medium: 1, low: 2 };

/** A model can reorder known findings. Only the server supplies claims and fixes. */
export function prioritize(findings: SiteFinding[], order: string[]) {
  const preferred = new Map(order.map((id, i) => [id, i]));
  return [...findings].sort((a,b) => rank[a.severity] - rank[b.severity]
    || (preferred.get(a.id) ?? Infinity) - (preferred.get(b.id) ?? Infinity));
}

export async function reviewSite(config: NexusConfig, findings: SiteFinding[], signal: AbortSignal): Promise<ReviewResult> {
  const result: ReviewResult = { order: null, usage: [], paused: false };
  if (!canReview(config) || !findings.length) return result;
  let remaining = MODEL_RESERVATION;
  async function ask(role: string, issues: SiteFinding[]) {
    if (!issues.length) return [];
    // Only controlled slugs, severity and page counts. No origin, URLs, titles,
    // free text, prices, buyer information, HTML, attachments or tools.
    const rows = issues.map((issue, i) => [i+1, issue.id, issue.severity, issue.urls.length].join(" ")).join("\n");
    const prompt = role + " Rank these issues by buyer risk then reach. Rows: number, issue, severity, affected pages. Return up to 3 row numbers in priority order, separated by spaces. Digits only, no explanation.\n" + rows;
    if (signal.aborted || result.paused || remaining < CALL || Buffer.byteLength(prompt) > INPUT - 64) return null;
    remaining -= CALL;
    try {
      const response = await (config.fetch ?? fetch)(NEXUS_BASE_URL + "/chat/completions", {
        method: "POST", redirect: "error", signal,
        headers: { authorization: "Bearer " + config.apiKey, "content-type": "application/json" },
        body: JSON.stringify({
          model: "auto", messages: [{ role: "user", content: prompt }],
          temperature: 0, n: 1, reasoning_effort: "none", stream: false,
          prompt_truncate_len: INPUT, max_tokens: OUTPUT,
        }),
      });
      if (!response.ok) {
        await response.body?.cancel();
        return null;
      }
      const data = await response.json() as {
        model?: string; usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number };
        choices?: {finish_reason?: string; message?: {content?: string}}[];
      };
      const { prompt_tokens: input, completion_tokens: output, cost } = data.usage ?? {};
      if (!data.model || typeof input !== "number" || typeof output !== "number" || typeof cost !== "number"
          || !Number.isSafeInteger(input) || !Number.isSafeInteger(output) || input < 1 || output < 0
          || !Number.isFinite(cost) || cost < 0) return null;
      const micros = Math.ceil(cost * 1_000_000);
      result.usage.push({ model: data.model.slice(0,120), input, output, micros });
      if (input > INPUT || output > OUTPUT || micros > CALL || micros > input * INPUT_MICROS + output * OUTPUT_MICROS) {
        result.paused = true;
        return null;
      }
      const choice = data.choices?.[0];
      const text = choice?.message?.content?.trim();
      if (choice?.finish_reason !== "stop" || !text || !/^\d{1,2}(?:[\s,]+\d{1,2}){0,2}$/.test(text)) return null;
      const ids = text.split(/[\s,]+/).map(n => issues[Number(n)-1]);
      if (ids.some(v => !v) || new Set(ids).size !== ids.length) return null;
      return ids.map(v => v!);
    } catch { return null; }
  }

  const [catalog, journey] = await Promise.all([
    ask("Catalog reviewer. Check if a buyer can identify and price an offer.", findings.filter(f => f.category === "catalog")),
    ask("Journey reviewer. Check if a buyer can act on the right offer.", findings.filter(f => f.category === "journey")),
  ]);
  if (!catalog || !journey || result.paused) return result;
  const priority = await ask("Editor. Each reviewer listed its highest priority first. Choose the most important fixes.", [...catalog, ...journey]);
  if (priority?.length && !result.paused) result.order = priority.map(f => f.id);
  return result;
}
