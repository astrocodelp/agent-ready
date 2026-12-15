import rehypeParse from "rehype-parse";
import { unified } from "unified";
import { checkedUrl, validateAgentCard } from "./core/card.js";
import { sameWebsite } from "./core/common.js";
import { type HastNode, inspectWebsite, type Reader } from "./core/website.js";
import type { Fetcher } from "./fetcher.js";

export interface Check {
  readonly id: string;
  readonly label: string;
  readonly pass: boolean;
  readonly detail: string;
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

export interface ScanResult {
  readonly url: string;
  readonly origin: string;
  readonly score: number;
  readonly sections: readonly Section[];
  /** Facts the generators use. Untrusted site content. */
  readonly site: {
    readonly title: string | null;
    readonly description: string | null;
    readonly text: string;
    readonly links: readonly PageLink[];
    readonly forms: readonly string[];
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
      if (name) declarativeTools.push(name);
      const label =
        name ||
        (typeof props.ariaLabel === "string" && props.ariaLabel) ||
        (typeof props.action === "string" && props.action) ||
        (typeof props.id === "string" && props.id) ||
        "form";
      if (forms.length < 10) forms.push(String(label).slice(0, 80));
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
    scripts: scripts.slice(0, 12),
    inlineScript,
    declarativeTools,
    mcpLink,
  };
}

/** Names of WebMCP tools a script registers, or ["(unnamed)"] if it registers some. */
export function webmcpToolsIn(source: string): string[] {
  if (!/modelContext/u.test(source)) return [];
  if (!/registerTool|provideContext/u.test(source)) return [];
  const names = new Set<string>();
  for (const match of source.matchAll(
    /name\s*:\s*["'`]([a-z][a-z0-9_.-]{1,63})["'`]/giu,
  )) {
    if (match[1]) names.add(match[1]);
    if (names.size >= 12) break;
  }
  return names.size ? [...names] : ["(unnamed)"];
}

function sectionOf(
  id: Section["id"],
  title: string,
  checks: Check[],
): Section {
  const passed = checks.filter((check) => check.pass).length;
  return {
    id,
    title,
    checks,
    score: checks.length ? Math.round((100 * passed) / checks.length) : 0,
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
  const reader: Reader = async (url, kind) => {
    const result = await fetcher(url, {
      accept:
        kind === "html"
          ? "text/html,*/*;q=0.5"
          : kind === "sitemap"
            ? "application/xml,text/xml,*/*;q=0.5"
            : "text/markdown,text/plain,*/*;q=0.5",
    });
    if (result.redirect) return { redirect: result.redirect };
    if (result.status >= 400) throw new Error(`HTTP ${result.status}`);
    if (kind === "html") html = result.body;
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
      get(page.pathname, "text/markdown"),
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
      mcpFileOk = typeof JSON.parse(mcpFile.body) === "object";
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
  const a2a = sectionOf("a2a", "A2A agent", [
    {
      id: "card",
      label: "Agent Card published",
      pass: !!cardBody,
      detail: cardBody
        ? "/.well-known/agent-card.json answers."
        : "No Agent Card at /.well-known/agent-card.json. Other agents cannot discover or hire yours.",
    },
    {
      id: "card-valid",
      label: "Agent Card is valid",
      pass: !!validation?.valid,
      detail: validation
        ? validation.valid
          ? `A2A card for "${validation.name}" with ${validation.skills?.length ?? 0} skills.`
          : validation.message
        : "Nothing to validate yet.",
    },
    {
      id: "card-tasks",
      label: "Accepts text tasks",
      pass: !!validation?.compatible,
      detail: validation?.valid
        ? validation.message
        : "A JSON-RPC interface on your origin lets marketplaces send it a text task.",
    },
  ]);
  const webmcp = sectionOf("webmcp", "WebMCP and MCP", [
    {
      id: "webmcp",
      label: "WebMCP tools in the page",
      pass: webmcpTools.length > 0,
      detail: webmcpTools.length
        ? `The page registers ${webmcpTools.join(", ")}.`
        : "No WebMCP tools found in the page or its first scripts (code loaded later is not seen). Register tools with document.modelContext so browser agents act through your UI safely.",
    },
    {
      id: "mcp",
      label: "MCP discovery",
      pass: mcpFileOk || facts.mcpLink,
      detail:
        mcpFileOk || facts.mcpLink
          ? "The site advertises an MCP server."
          : "No /.well-known/mcp.json or rel=\"mcp\" link. Advertise a remote MCP server if you run one.",
    },
  ]);
  const sections = [pageSection, discovery, a2a, webmcp];
  return {
    url: report.url,
    origin,
    score: Math.round(
      sections.reduce((sum, section) => sum + section.score, 0) /
        sections.length,
    ),
    sections,
    site: {
      title: report.checks[0]?.pass ? (report.checks[0].detail ?? null) : null,
      description: report.checks[1]?.pass
        ? (report.checks[1].detail ?? null)
        : null,
      text: report.text.slice(0, 8000),
      links: facts.links,
      forms: facts.forms,
      agentCard: cardBody
        ? { url: `${origin}/.well-known/agent-card.json`, body: cardBody }
        : null,
      agentCardValid: !!validation?.valid,
      hasLlmsTxt: report.index,
      webmcpTools,
    },
    durationMs: now() - started,
  };
}
