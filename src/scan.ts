import { inspectCommerce, type CommerceReport } from "./commerce.js";
import rehypeParse from "rehype-parse";
import { unified } from "unified";
import { checkedUrl, digest, validateAgentCard } from "./core/card.js";
import { sameWebsite } from "./core/common.js";
import { type HastNode, inspectWebsite, type Reader } from "./core/website.js";
import type { Fetcher } from "./fetcher.js";

export interface Check {
  readonly id: string;
  readonly label: string;
  readonly pass: boolean;
  readonly detail: string;
  /** Runtime checks need separate authorization and do not affect a static score. */
  readonly status?: "untested";
}

export interface Section {
  readonly id: "page" | "discovery" | "a2a" | "webmcp";
  readonly title: string;
  readonly score: number;
  readonly checks: readonly Check[];
}

export interface PageLink {
  readonly url: string;
  readonly text: string;
}

interface SearchField {
  readonly path: string;
  readonly param: string;
}

export interface ScanResult {
  readonly url: string;
  readonly origin: string;
  readonly cacheable: boolean;
  readonly generationBlocked: string | null;
  readonly commerce: CommerceReport | null;
  readonly evidenceHash: string;
  readonly score: number;
  readonly sections: readonly Section[];
  /** Facts the generators use. Untrusted site content. */
  readonly site: {
    readonly title: string | null;
    readonly description: string | null;
    readonly text: string;
    readonly links: readonly PageLink[];
    readonly forms: readonly string[];
    readonly searchFields: readonly SearchField[];
    readonly agentCard: { readonly url: string; readonly body: string } | null;
    readonly agentCardValid: boolean;
    readonly hasLlmsTxt: boolean;
    readonly webmcpTools: readonly string[];
  };
  readonly durationMs: number;
}

/** Crawlers and fetchers of the main AI assistants, checked in robots.txt. */
export const AI_AGENTS = [
  "GPTBot",
  "OAI-SearchBot",
  "ChatGPT-User",
  "ClaudeBot",
  "Claude-User",
  "Claude-SearchBot",
  "PerplexityBot",
  "Perplexity-User",
  "Google-Extended",
  "Applebot-Extended",
  "CCBot",
] as const;

/** Agents a robots.txt shuts out of the whole site. */
export function blockedAgents(robots: string): string[] {
  const groups: { agents: string[]; disallowAll: boolean; allowAll: boolean }[] =
    [];
  let current: (typeof groups)[number] | null = null;
  let lastWasAgent = false;
  for (const raw of robots.split(/\r?\n/u)) {
    const line = raw.replace(/#.*$/u, "").trim();
    const match = /^([A-Za-z-]+)\s*:\s*(.*)$/u.exec(line);
    if (!match) continue;
    const key = (match[1] ?? "").toLowerCase();
    const value = (match[2] ?? "").trim();
    if (key === "user-agent") {
      if (!current || !lastWasAgent) {
        current = { agents: [], disallowAll: false, allowAll: false };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (!current) continue;
    if (key === "disallow" && value === "/") current.disallowAll = true;
    if (key === "allow" && value === "/") current.allowAll = true;
  }
  return AI_AGENTS.filter((agent) => {
    const own = groups.filter((group) =>
      group.agents.includes(agent.toLowerCase()),
    );
    const applying = own.length
      ? own
      : groups.filter((group) => group.agents.includes("*"));
    return applying.some((group) => group.disallowAll && !group.allowAll);
  });
}

function textOf(node: HastNode): string {
  if (node.type === "text") return node.value ?? "";
  return (node.children ?? []).map(textOf).join("");
}

function walk(node: HastNode, visit: (node: HastNode) => void, depth = 0) {
  if (depth > 100) return;
  visit(node);
  for (const child of node.children ?? []) walk(child, visit, depth + 1);
}

export interface HtmlFacts {
  readonly links: PageLink[];
  readonly forms: string[];
  readonly searchFields: SearchField[];
  readonly scripts: string[];
  readonly inlineScript: string;
  readonly declarativeTools: string[];
  readonly mcpLink: boolean;
}

/** Same-site links, forms, scripts and WebMCP hints from the page HTML. */
export function htmlFacts(html: string, base: URL): HtmlFacts {
  const tree = unified().use(rehypeParse).parse(html) as HastNode;
  const links: PageLink[] = [];
  const seen = new Set<string>();
  const forms: string[] = [];
  const searchFields: SearchField[] = [];
  const scripts: string[] = [];
  const declarativeTools: string[] = [];
  let inlineScript = "";
  let mcpLink = false;
  walk(tree, (node) => {
    const props = node.properties ?? {};
    if (node.tagName === "a" && typeof props.href === "string") {
      try {
        const target = new URL(props.href, base);
        target.hash = "";
        const text = textOf(node).replace(/\s+/gu, " ").trim();
        if (
          target.protocol === "https:" &&
          sameWebsite(base, target) &&
          !target.username && !target.password && !target.search &&
          text &&
          !seen.has(target.href) &&
          links.length < 40
        ) {
          seen.add(target.href);
          links.push({ url: target.href, text: text.slice(0, 80) });
        }
      } catch {}
    }
    if (node.tagName === "form") {
      const name =
        (typeof props.toolName === "string" && props.toolName) ||
        (typeof props.toolname === "string" && props.toolname) ||
        "";
      if (name.trim()) declarativeTools.push(name.trim());
      let action: URL | undefined;
      try {
        const target = new URL(typeof props.action === "string" ? props.action : "", base);
        if (target.origin === base.origin && !target.username && !target.password && !target.search) {
          action = target;
        }
      } catch {}
      const label =
        name ||
        (typeof props.ariaLabel === "string" && props.ariaLabel) ||
        (props.action && action?.pathname) ||
        (typeof props.id === "string" && props.id) ||
        "form";
      if (forms.length < 10) forms.push(String(label).slice(0, 80));
      if (action && String(props.method ?? "get").toLowerCase() === "get") {
        const path = action.pathname;
        walk(node, (field) => {
          if (field.tagName !== "input" || searchFields.length >= 10) return;
          const attrs = field.properties ?? {};
          const search = attrs.type === "search" || props.role === "search" || /\/search\/?$/iu.test(path);
          const param = attrs.name;
          if (search && ["text", "search"].includes(String(attrs.type ?? "text")) &&
              !attrs.disabled && typeof param === "string" && /^[a-z][a-z0-9_-]{0,30}$/iu.test(param)) {
            searchFields.push({ path, param });
          }
        });
      }
    }
    if (node.tagName === "script") {
      if (typeof props.src === "string") {
        try {
          const src = new URL(props.src, base);
          if (src.protocol === "https:" && sameWebsite(base, src))
            scripts.push(src.href);
        } catch {}
      } else if (inlineScript.length < 500_000) {
        inlineScript += `\n${textOf(node)}`;
      }
    }
    if (node.tagName === "link") {
      const rel = props.rel;
      const rels = Array.isArray(rel) ? rel.map(String) : [String(rel ?? "")];
      if (rels.some((value) => /\bmcp\b/iu.test(value))) mcpLink = true;
    }
  });
  return {
    links,
    forms,
    searchFields,
    scripts: scripts.slice(0, 12),
    inlineScript,
    declarativeTools,
    mcpLink,
  };
}

/** Static hints only. Recognize literal tools, including our two export formats. */
export function webmcpToolsIn(source: string): string[] {
  if (!/\bmodelContext\b/u.test(source)) return [];
  const names = new Set<string>();
  const literals = /\bregisterTool\s*\(\s*\{[^{}]{0,800}?\bname\s*:\s*["'`]([a-z][a-z0-9_.-]{0,63})["'`]/giu;
  for (const [, name] of source.matchAll(literals)) {
    if (name) names.add(name);
    if (names.size >= 12) return [...names];
  }
  const declarations = /\bprovideContext\s*\(\s*\{\s*tools\s*:\s*\[([\s\S]*?)\]\s*\}\s*\)/gu;
  const lists = Array.from(source.matchAll(declarations), (match) => match[1] ?? "");
  if (/\bregisterTool\s*\(\s*tool\b/u.test(source)) {
    const lookup = /\btool\s*=\s*lookupTool\(\s*["']([a-z][a-z0-9_.-]{0,63})["']/iu.exec(source);
    if (lookup?.[1]) names.add(lookup[1]);
    const loop = /\bconst tools = \[([\s\S]*?)\];\s*for \(const tool of tools\)/u.exec(source);
    if (loop?.[1]) lists.push(loop[1]);
  }
  for (const list of lists) {
    for (const [, name] of list.matchAll(/\{\s*name\s*:\s*["'`]([a-z][a-z0-9_.-]{0,63})["'`]/giu)) {
      if (name) names.add(name);
      if (names.size >= 12) return [...names];
    }
  }
  return [...names];
}

function sectionOf(
  id: Section["id"],
  title: string,
  checks: Check[],
): Section {
  const scored = checks.filter((check) => !check.status);
  const passed = scored.filter((check) => check.pass).length;
  return {
    id,
    title,
    checks,
    score: scored.length ? Math.round((100 * passed) / scored.length) : 0,
  };
}

/** Scan a public website for AI readiness. Never throws for site problems. */
export async function scanWebsite(
  input: string,
  fetcher: Fetcher,
  now: () => number = Date.now,
): Promise<ScanResult | { error: string }> {
  const started = now();
  let html = "";
  let privatePage = false;
  let privateSource = false;
  const reader: Reader = async (url, kind) => {
    const result = await fetcher(url, {
      accept:
        kind === "html"
          ? "text/html,*/*;q=0.5"
          : kind === "sitemap"
            ? "application/xml,text/xml,*/*;q=0.5"
            : "text/markdown,text/plain,*/*;q=0.5",
    });
    if (result.privateResponse) privateSource = true;
    if (result.redirect) return { redirect: result.redirect };
    if (result.status >= 400) throw new Error(`HTTP ${result.status}`);
    if (kind === "html") {
      html = result.body;
      privatePage = result.privateResponse;
    }
    return { body: result.body, privateResponse: result.privateResponse };
  };
  const inspected = await inspectWebsite(input, reader);
  if ("error" in inspected || !inspected.report) {
    return { error: inspected.error ?? "The site could not be read." };
  }
  const report = inspected.report;
  const page = new URL(report.url);
  const origin = page.origin;

  /** GET a same-site file, following up to two same-site redirects. */
  async function get(path: string, accept: string, maxBytes = 300_000) {
    let url = new URL(path, origin);
    for (let hop = 0; hop < 3; hop++) {
      try {
        const result = await fetcher(url, { accept, maxBytes });
        if (result.privateResponse) privateSource = true;
        if (!result.redirect) return result.status < 400 ? result : null;
        const next = checkedUrl(result.redirect);
        if (!sameWebsite(url, next)) return null;
        url = next;
      } catch {
        return null;
      }
    }
    return null;
  }

  const facts = htmlFacts(html, page);
  const [robots, card, markdown, mcpFile, ...scriptBodies] = await Promise.all(
    [
      get("/robots.txt", "text/plain"),
      get("/.well-known/agent-card.json", "application/json", 128 * 1024),
      get(page.href, "text/markdown"),
      get("/.well-known/mcp.json", "application/json", 64 * 1024),
      ...facts.scripts.map((src) =>
        get(src, "application/javascript", 400_000),
      ),
    ],
  );

  const blocked = robots ? blockedAgents(robots.body) : [];
  const webmcpTools = [
    ...new Set([
      ...facts.declarativeTools,
      ...webmcpToolsIn(facts.inlineScript),
      ...scriptBodies.flatMap((body) => (body ? webmcpToolsIn(body.body) : [])),
    ]),
  ];
  // Single-page apps answer unknown paths with HTML; only JSON counts.
  const cardBody = card?.body.trimStart().startsWith("{") ? card.body : null;
  const validation = cardBody ? validateAgentCard(origin, cardBody) : null;
  const markdownServed =
    !!markdown && /text\/markdown/iu.test(markdown.contentType);
  let mcpFileOk = false;
  if (mcpFile) {
    try {
      const doc = JSON.parse(mcpFile.body);
      mcpFileOk = !!doc && typeof doc === "object" && !Array.isArray(doc) && Object.keys(doc).length > 0;
    } catch {}
  }

  const pageSection = sectionOf(
    "page",
    "Readable page",
    report.checks.map((check, index) => ({
      id: `page-${index}`,
      label: check.label,
      pass: check.pass,
      detail: check.detail,
    })),
  );
  const discovery = sectionOf("discovery", "Discovery", [
    {
      id: "robots",
      label: "AI assistants allowed",
      pass: blocked.length === 0,
      detail: blocked.length
        ? `robots.txt shuts out ${blocked.join(", ")}. Allow the assistants you want to cite and use your site.`
        : robots
          ? "robots.txt lets the main AI crawlers and assistants in."
          : "No robots.txt. Crawlers may read everything; add one to state your rules.",
    },
    {
      id: "llms",
      label: "llms.txt",
      pass: report.index,
      detail: report.index
        ? "/llms.txt gives agents a Markdown map of the site."
        : "Add /llms.txt: a Markdown summary and the links an agent should read first.",
    },
    {
      id: "sitemap",
      label: "Sitemap",
      pass: report.sitemap,
      detail: report.sitemap
        ? "/sitemap.xml lists your pages."
        : "Publish /sitemap.xml so agents and search engines find every page.",
    },
    {
      id: "structured",
      label: "Structured data",
      pass: report.structured,
      detail: report.structured
        ? "The page carries JSON-LD."
        : "Add JSON-LD (Organization, Product or Service) so agents read facts, not guesses.",
    },
    {
      id: "markdown",
      label: "Markdown for agents",
      pass: markdownServed,
      detail: markdownServed
        ? "The page answers Accept: text/markdown with Markdown."
        : "Serve a Markdown copy when a client sends Accept: text/markdown. It is smaller and cleaner for agents.",
    },
  ]);
  const modes = validation?.valid && cardBody ? JSON.parse(cardBody) : null;
  const a2a = sectionOf("a2a", "A2A card", [
    {
      id: "card",
      label: "Agent Card published",
      pass: !!cardBody,
      detail: cardBody
        ? "/.well-known/agent-card.json answers."
        : "No Agent Card found. Publish one only if you operate an A2A agent.",
    },
    {
      id: "card-valid",
      label: "Agent Card is valid",
      pass: !!validation?.valid,
      detail: validation
        ? validation.valid
          ? `A2A card for "${validation.name}" with ${validation.skills?.length ?? 0} ${validation.skills?.length === 1 ? "skill" : "skills"}.`
          : validation.message
        : "Nothing to validate yet.",
    },
    {
      id: "card-modes",
      label: "Declared text input and text or JSON output",
      pass: !!modes && modes.defaultInputModes.includes("text/plain") &&
        modes.defaultOutputModes.some((mode: string) => /^(?:text\/plain|application\/(?:[a-z0-9.-]+\+)?json)$/iu.test(mode)),
      detail: modes
        ? `The card declares ${modes.defaultInputModes.join(", ")} input and ${modes.defaultOutputModes.join(", ")} output. ` +
          (validation?.compatible
            ? "It describes anonymous plain-text tasks over JSON-RPC."
            : "This differs from the anonymous plain-text profile.")
        : "A valid card identifies its input and output formats.",
    },
    {
      id: "card-tasks",
      label: "Live A2A task",
      pass: false,
      status: "untested",
      detail: "The scan reads metadata only. It never sends tasks or verifies signatures.",
    },
  ]);
  const webmcp = sectionOf("webmcp", "WebMCP and MCP discovery", [
    {
      id: "webmcp",
      label: "Named WebMCP tools in source",
      pass: webmcpTools.length > 0,
      detail: webmcpTools.length
        ? `Found declarations for ${webmcpTools.join(", ")}.`
        : "No named tools found in the HTML or the first 12 same-site scripts. Dynamically registered tools can be missed.",
    },
    {
      id: "webmcp-call",
      label: "Browser tool call",
      pass: false,
      status: "untested",
      detail: "The scanner does not run page scripts. Test registration and one read-only call in a supported browser.",
    },
    {
      id: "mcp",
      label: "MCP discovery",
      pass: mcpFileOk || facts.mcpLink,
      detail:
        mcpFileOk || facts.mcpLink
          ? "Found a discovery file or link. The server has not been tested."
          : "No /.well-known/mcp.json or rel=\"mcp\" link. Advertise a remote MCP server if you run one.",
    },
  ]);
  const sections = [pageSection, discovery, a2a, webmcp];
  const site = {
    title: report.checks[0]?.pass ? (report.checks[0].detail ?? null) : null,
    description: report.checks[1]?.pass
      ? (report.checks[1].detail ?? null)
      : null,
    text: report.text.slice(0, 8000),
    links: facts.links,
    forms: facts.forms,
    searchFields: facts.searchFields,
    agentCard: cardBody
      ? { url: `${origin}/.well-known/agent-card.json`, body: cardBody }
      : null,
    agentCardValid: !!validation?.valid,
    hasLlmsTxt: report.index,
    webmcpTools,
  };
  const generationBlocked = privatePage || report.noindex
    ? "This page sets a privacy, cookie or noindex signal. Use the local workshop to keep its text out of the model."
    : null;
  const commerce = generationBlocked ? null : inspectCommerce(html, report.url);
  return {
    url: report.url,
    origin,
    commerce,
    cacheable: inspected.cacheable && !privateSource,
    generationBlocked,
    evidenceHash: digest({ url: report.url, sections, site, commerce, generationBlocked }),
    score: Math.round(
      sections.reduce((sum, section) => sum + section.score, 0) /
        sections.length,
    ),
    sections,
    site,
    durationMs: now() - started,
  };
}
