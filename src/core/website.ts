import rehypeParse from "rehype-parse";
import { unified } from "unified";
import { checkedUrl } from "./card.js";
import { sameWebsite } from "./common.js";
export interface HastNode {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
}

export interface PageFacts {
  readonly title: string | null;
  readonly description: string | null;
  readonly canonical: string | null;
  readonly noindex: boolean;
}

export function children(node: HastNode): HastNode[] {
  return node.children ?? [];
}

export function find(
  node: HastNode,
  test: (node: HastNode) => boolean,
): HastNode | null {
  if (test(node)) {
    return node;
  }
  for (const child of children(node)) {
    const found = find(child, test);
    if (found) {
      return found;
    }
  }
  return null;
}

function textOf(node: HastNode): string {
  if (node.type === "text") {
    return node.value ?? "";
  }
  return children(node).map(textOf).join("");
}

function property(node: HastNode, name: string): string | null {
  const value = node.properties?.[name];
  if (typeof value === "string") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.join(" ");
  }
  return null;
}

export function isElement(node: HastNode, tag: string): boolean {
  return node.type === "element" && node.tagName === tag;
}

function metaContent(head: HastNode | null, name: string): string | null {
  if (!head) {
    return null;
  }
  const meta = find(
    head,
    (node) =>
      isElement(node, "meta") &&
      (property(node, "name") ?? "").toLowerCase() === name,
  );
  return meta ? property(meta, "content") : null;
}

/** The facts an agent needs from the page's head. */
export function pageFacts(tree: HastNode): PageFacts {
  const head = find(tree, (node) => isElement(node, "head"));
  const titleNode = head
    ? find(head, (node) => isElement(node, "title"))
    : null;
  const canonical = head
    ? find(
        head,
        (node) =>
          isElement(node, "link") &&
          (property(node, "rel") ?? "").split(" ").includes("canonical"),
      )
    : null;
  const robots = metaContent(head, "robots") ?? "";
  const title = titleNode ? textOf(titleNode).trim() : "";
  const description = metaContent(head, "description")?.trim() ?? "";
  return {
    title: title || null,
    description: description || null,
    canonical: canonical ? property(canonical, "href") : null,
    noindex: /\bnoindex\b/i.test(robots),
  };
}

const hidden = new Set([
  "head",
  "template",
  "script",
  "style",
  "noscript",
  "iframe",
  "svg",
  "canvas",
  "input",
  "textarea",
  "select",
  "dialog",
]);
const blocks = new Set([
  "main",
  "section",
  "article",
  "p",
  "div",
  "br",
  "ul",
  "li",
  "ol",
  "footer",
  "header",
  "nav",
  "tr",
  "blockquote",
  "pre",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
]);

const maxText = 40000;

export function analyzePage(html: string) {
  const tree = unified().use(rehypeParse).parse(html) as HastNode;
  const facts = pageFacts(tree);
  const lines: string[] = [];
  let headings = 0,
    links = 0,
    structured = false;
  function walk(node: HastNode, depth: number) {
    if (depth > 100) return;
    const tag = node.tagName ?? "";
    const attrs = node.properties ?? {};
    if (tag === "head") {
      for (const child of node.children ?? []) {
        if (child.tagName === "script") walk(child, depth + 1);
      }
      return;
    }
    if (tag === "script" && attrs.type === "application/ld+json") {
      try {
        const value = JSON.parse(node.children?.[0]?.value ?? "");
        if (
          [value]
            .flat()
            .some(
              (item) =>
                item &&
                typeof item === "object" &&
                (item["@type"] || item["@graph"]),
            )
        )
          structured = true;
      } catch {}
    }
    if (
      hidden.has(tag) ||
      attrs.hidden ||
      attrs.ariaHidden === "true" ||
      attrs.ariaHidden === true
    )
      return;
    if (node.type === "text" && node.value)
      lines.push(node.value.replace(/\s+/gu, " "));
    if (
      tag === "a" &&
      typeof attrs.href === "string" &&
      attrs.href &&
      !attrs.href.startsWith("#") &&
      /^(?:https?:|[^:]+$)/iu.test(attrs.href)
    )
      links++;
    if (tag === "h1") headings++;
    if (blocks.has(tag)) lines.push("\n");
    if (tag === "td" || tag === "th") lines.push(" ");
    for (const child of node.children ?? []) walk(child, depth + 1);
    if (blocks.has(tag)) lines.push("\n");
  }
  walk(tree, 0);
  const text = lines
    .join("")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .join("\n");
  const checks = [
    {
      label: "Page title",
      pass: !!facts.title,
      detail:
        facts.title?.slice(0, 200) ??
        "Give the page a descriptive title in the HTML head.",
    },
    {
      label: "Page summary",
      pass: !!facts.description,
      detail:
        facts.description?.slice(0, 240) ??
        "Add a meta description explaining who this page helps.",
    },
    {
      label: "Main heading",
      pass: headings === 1,
      detail:
        headings === 1
          ? "One H1 in the page body."
          : `Found ${headings}. Use one H1 to name the page and H2s for its sections.`,
    },
    {
      label: "Readable text",
      pass: text.length >= 150,
      detail: `${text.length} characters before scripts run. ${text.length < 150 ? "Render at least 150 characters of useful copy in the initial HTML." : "The initial HTML contains readable copy."}`,
    },
    {
      label: "Links",
      pass: links > 0,
      detail: links
        ? `${links} links with a destination.`
        : "Use regular links with an href for navigation.",
    },
    {
      label: "Canonical address",
      pass: !!facts.canonical,
      detail:
        facts.canonical?.slice(0, 200) ??
        "Add a canonical link pointing to the preferred page address.",
    },
  ];
  return {
    text: text.slice(0, maxText),
    truncated: text.length > maxText,
    checks,
    score: Math.round(
      (100 * checks.filter((item) => item.pass).length) / checks.length,
    ),
    structured,
    noindex: facts.noindex,
  };
}

export type Reader = (
  url: URL,
  kind: "html" | "sitemap" | "index",
) => Promise<
  { body: string; privateResponse?: boolean } | { redirect: string }
>;
export class WebsiteError extends Error {}
export function websiteUrl(value: string) {
  const input = value.trim();
  return checkedUrl(input.includes("://") ? input : `https://${input}`);
}
export async function inspectWebsite(value: string, reader: Reader) {
  let url: URL;
  try {
    url = websiteUrl(value);
  } catch {
    return {
      error:
        "Enter a public HTTPS page without credentials, a query or a fragment.",
    } as const;
  }
  try {
    for (let hop = 0; hop <= 3; hop++) {
      const result = await reader(url, "html");
      if ("redirect" in result) {
        try {
          const next = checkedUrl(new URL(result.redirect, url).href);
          if (!sameWebsite(url, next)) throw Error();
          url = next;
        } catch {
          return {
            error:
              "This page redirects outside the permitted site or URL format. Enter the final public HTTPS address directly.",
          };
        }
        continue;
      }
      const page = analyzePage(result.body);
      async function optional(path: string, kind: "sitemap" | "index") {
        try {
          const doc = await reader(new URL(path, url), kind);
          if (!("body" in doc)) return false;
          return kind === "sitemap"
            ? /<(?:urlset|sitemapindex)\b/i.test(doc.body)
            : /^#\s+\S/m.test(doc.body) && !/<html\b/i.test(doc.body);
        } catch {
          return false;
        }
      }
      const [sitemap, index] = await Promise.all([
        optional("/sitemap.xml", "sitemap"),
        optional("/llms.txt", "index"),
      ]);
      return {
        cacheable: !result.privateResponse && !page.noindex && hop === 0,
        report: { ...page, url: url.href, sitemap, index },
      } as const;
    }
  } catch (error) {
    if (error instanceof WebsiteError) return { error: error.message };
    return {
      error:
        "We couldn’t finish reading the page over HTTPS. Check the address and try again in a minute.",
    };
  }
  return {
    error:
      "The site redirected more than three times. Enter the final public HTTPS address directly.",
  };
}
