import { checkedUrl } from "./core/card.js";
import { inspectWebsite, WebsiteError } from "./core/website.js";
import type { Fetcher } from "./fetcher.js";
import { GITHUB_GRANT, reviewAttachments } from "./attachment-review.js";

type Id = string | number | null;
const object = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;

const guides = {
  catalog: {
    firstTool: "Look up products and compare listed prices.",
    prepare: "Check each product name and price against the public catalog.",
    verify: "Try a known item and a missing one. Reject order requests and avoid promises about stock.",
    nextStep: "Try 'date gift boxes' in the Palm & Dune sample. Check that the two prices match the catalog.",
  },
  services: {
    firstTool: "Find a service and its published terms.",
    prepare: "Check service descriptions and any prices against the public service directory.",
    verify: "Try a listed service and an unavailable one. Reject bookings and leave missing prices unknown.",
    nextStep: "Try 'wheel repair' in the Fix Bay sample. The shop lists the price as “on request”.",
  },
  general: {
    firstTool: "Choose a question your customers often ask.",
    prepare: "Find an owner-approved public source for the answer.",
    verify: "Check a known answer and a missing fact. Make sure visitors can still use the site without a tool.",
    nextStep: "The workshop supports product and service lookups. For other tasks, use this checklist independently.",
  },
} as const;

export const a2aError = (id: Id, code: number, message: string) =>
  ({ jsonrpc: "2.0", id, error: { code, message } });

const connectionTest = "StellarFirm connection test: reply with one short sentence that says hello. No real work is requested.";
type OutputMode = "both" | "text" | "json";

function publicOutputMode(configuration: unknown): OutputMode | "invalid" | "unsupported" {
  if (configuration === undefined) return "both";
  const config = object(configuration);
  if (!config) return "invalid";
  const modes = config.acceptedOutputModes;
  if (modes === undefined) return "both";
  if (!Array.isArray(modes) || !modes.length || modes.some(mode => typeof mode !== "string" || !mode.trim()))
    return "invalid";
  const accepted = new Set(modes.map(mode => mode.trim().toLowerCase()));
  const json = accepted.has("application/json");
  if (accepted.has("text/plain")) return json ? "both" : "text";
  return json ? "json" : "unsupported";
}

function answer(id: Id, messageId: string, data: object, text: string, output: OutputMode = "both") {
  // The browser planner reads the structured part at index 0.
  const parts = output === "text" ? [{ text }] : output === "json" ? [{ data }] : [{ data }, { text }];
  return {
    jsonrpc: "2.0", id,
    result: { message: { role: "ROLE_AGENT", messageId, parts } },
  };
}

/** Parse before fetching so the server can debit the same scan quota as the web app. */
export function planRpc(
  input: unknown,
  version: string | string[] | undefined,
  newId: () => string,
  verifiedMessageId?: string,
) {
  const request = object(input);
  const id = request?.id;
  if (!request || request.jsonrpc !== "2.0" || !(typeof id === "string" || typeof id === "number" || id === null))
    return a2aError(null, -32600, "Invalid JSON-RPC request.");
  if (version !== "1.0") return a2aError(id, -32009, "Use A2A-Version: 1.0.");
  if (request.method !== "SendMessage") return a2aError(id, -32601, "Use SendMessage.");
  const params = object(request.params);
  const message = object(params?.message);
  const parts = message?.parts;
  const invalid = () => a2aError(id, -32602, "Send one public HTTPS page URL or the word catalog, services or general as a single text part.");
  if (message?.role !== "ROLE_USER" || typeof message.messageId !== "string" || !message.messageId.trim()) return invalid();
  // This identifier comes only from the verified gateway receipt. Never take it from JSON metadata.
  if (verifiedMessageId !== undefined) {
    if (verifiedMessageId !== message.messageId) return a2aError(id, -32602, "The release does not match this message.");
    const report = reviewAttachments(parts, message.metadata);
    if (!report) return a2aError(id, -32602, "Review declined. Supply up to three approved UTF-8 code files without secrets, each at most 64 KiB. Shorten large excerpts.");
    const response = answer(id, newId(), report.data, report.text);
    return Buffer.byteLength(JSON.stringify(response)) > 64 * 1024
      ? a2aError(id, -32602, "The full patch exceeds the response limit. Use a smaller excerpt.")
      : response;
  }
  if (GITHUB_GRANT in (object(message.metadata) ?? {}) ||
      (Array.isArray(parts) && parts.some(item => "raw" in (object(item) ?? {})))) {
    return a2aError(id, -32602, "Private reviews require a verified NDA release. Do not send files through an anonymous request.");
  }
  const part = Array.isArray(parts) && parts.length === 1 ? object(parts[0]) : null;
  if (typeof part?.text !== "string" || part.text.length > 1024 ||
      Object.keys(part).some(key => !["text", "mediaType", "metadata"].includes(key)) ||
      (part.mediaType !== undefined && part.mediaType !== "text/plain")) return invalid();
  const output = publicOutputMode(params?.configuration);
  if (output === "invalid") return a2aError(id, -32602, "Use a nonempty array of media types for acceptedOutputModes.");
  if (output === "unsupported") return a2aError(id, -32005, "Choose text/plain or application/json for the reply.");
  const value = part.text.trim();
  const topic = value.toLowerCase();
  if (topic === "hello" || value === connectionTest)
    return answer(id, newId(), { name: "Agent Ready", status: "ok" }, "Hello from Agent Ready.", output);
  if (topic !== "catalog" && topic !== "services" && topic !== "general") {
    try {
      return { id, scanUrl: checkedUrl(value).href, ...(output === "both" ? {} : { output }) };
    } catch {
      return invalid();
    }
  }
  const guide = {
    topic,
    ...guides[topic],
    webMcp: "Register the owner-approved lookup on a supported browser and keep the ordinary website usable without it.",
    a2a: "Publish or link a card only after the owner has confirmed a real agent and verified the advertised interface. Otherwise omit A2A.",
    workshop: `https://agent-ready-phi-one.vercel.app/workshop/?topic=${topic}`,
    scope: "Guidance only. No live scan, write, purchase or publication.",
  };
  return answer(id, newId(), guide, [
    guide.firstTool, guide.prepare, guide.verify, guide.nextStep,
    guide.webMcp, guide.a2a, guide.workshop, guide.scope,
  ].join("\n"), output);
}

/** Review the initial HTML only. Do not fetch attachments, scripts or discovery files. */
export async function reviewPageRpc(
  { id, scanUrl, output }: { id: Id; scanUrl: string; output?: OutputMode },
  fetcher: Fetcher,
  newId: () => string,
) {
  const publicOnly = "Use an owner-approved public HTML page without privacy, cookie or noindex signals.";
  const result = await inspectWebsite(scanUrl, async (url, kind) => {
    if (kind !== "html") return { body: "" };
    // Apply this restriction on every redirect as well as the initial URL.
    const leaf = decodeURIComponent(url.pathname.split("/").at(-1) ?? "");
    if (/\.[a-z0-9]{1,12}$/iu.test(leaf) && !/\.(?:html?|xhtml|php|aspx?|jsp)$/iu.test(leaf))
      throw new WebsiteError("Send a public HTML page address. This scan does not review code files.");
    const page = await fetcher(url, { accept: "text/html" });
    if (page.privateResponse) throw new WebsiteError(publicOnly);
    if (page.redirect) return { redirect: page.redirect };
    if (page.status !== 200 || !/^text\/html(?:\s*;|$)/iu.test(page.contentType))
      throw new WebsiteError("The address did not return a public HTML page.");
    return { body: page.body };
  });
  if (!result.report) return a2aError(id, -32602, result.error ?? "The public page could not be read.");
  const { report } = result;
  if (report.noindex) return a2aError(id, -32602, publicOnly);

  const checks = [...report.checks, {
    label: "Structured data", pass: report.structured,
    detail: "Add JSON-LD for the page using only facts the owner has verified in the visible content.",
  }];
  const failed = checks.find(check => !check.pass);
  // Never echo page-supplied strings such as titles, descriptions or canonical links.
  const evidence = checks.map(({ label, pass }) => ({ label, pass }));
  const passed = evidence.filter(check => check.pass).length;
  const reason = failed
    ? `${passed} of ${checks.length} static checks passed. The first failed check was ${failed.label}.`
    : `All ${checks.length} static checks passed on the initial HTML. No correction surfaced in these checks.`;
  const correction = failed ? failed.detail || "Set the canonical link to the preferred public page address." : null;
  const retest = failed
    ? `After the owner applies the change, send the same URL again. Confirm that “${failed.label}” passes and check for regressions.`
    : "After the next release, send the same URL again and compare the results. Test a real buyer question separately.";
  const scope = "This review covers only the initial HTML. It cannot verify assistant answers, live tools or transactions. No changes were made.";
  const details = output === "text" ? evidence.map(check => (check.pass ? "PASS " : "FAIL ") + check.label) : [];
  return answer(id, newId(), { url: report.url, evidence, reason, correction, retest, scope },
    [reason, ...details, correction, retest, scope].filter(Boolean).join("\n"), output);
}
