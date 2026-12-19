import type { SiteSignals } from "./site-crawl.js";
import type { PageSummary, SiteFinding, SiteSnippet } from "./site-evidence.js";
import type { AiFix } from "./site-nexus.js";

export interface BundleFile { file: string; lang: SiteSnippet["lang"]; code: string }

type Kind = "organization" | "product" | "booking" | "llms" | "sitemap" | "robots";
interface Context {
  origin: string;
  entry: PageSummary;
  name: string;
  summaries: PageSummary[];
  signals: SiteSignals;
}

const rank = { high: 0, medium: 1, low: 2 };
const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);
const pageSlug = (url: string) => slug(new URL(url).pathname) || "home";
const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const json = (value: unknown) => JSON.stringify(value, null, 2);
const clip = (text: string, length: number) => text.length > length ? text.slice(0, length - 1).trimEnd() + "…" : text;

// Model fixes must not contradict the deterministic crawl. A sitemap can need
// improvement without being absent, so only reject claims that it is missing
// or needs to be created.
const missingSitemap = new RegExp(String.raw`(?:\b(?:no|missing|without|lack(?:s|ing)?)\s+(?:a\s+)?sitemap(?:\.xml)?\b|\bsitemap(?:\.xml)?\s+(?:is\s+|was\s+)?(?:missing|absent|not\s+found|unavailable)(?=\s*[.!?]|\s*$)|\b(?:publish|create|generate|set\s+up|add)\s+(?:a\s+)?sitemap(?:\.xml)?\b)`, "i");
const missingLlms = new RegExp(String.raw`(?:\b(?:no|missing|without|lack(?:s|ing)?)\s+(?:an?\s+)?llms\.?txt\b|\bllms\.?txt\s+(?:is\s+|was\s+)?(?:missing|absent|not\s+found|unavailable)(?=\s*[.!?]|\s*$)|\b(?:publish|create|generate|set\s+up|add)\s+(?:an?\s+)?llms\.?txt\b)`, "i");
const missingPrompt = new RegExp(String.raw`(?:\b(?:no|missing|without|lack(?:s|ing)?)\s+(?:a\s+)?prompt\.?txt\b|\bprompt\.?txt\s+(?:is\s+|was\s+)?(?:missing|absent|not\s+found|unavailable)(?=\s*[.!?]|\s*$)|\b(?:publish|create|generate|set\s+up|add)\s+(?:a\s+)?prompt\.?txt\b)`, "i");

function contradictsSignals(fix: AiFix, signals: SiteSignals) {
  const text = fix.title + " " + fix.why;
  return (signals.sitemap !== "absent" && missingSitemap.test(text)) ||
    (signals.llmsTxt !== "absent" && missingLlms.test(text)) ||
    (signals.promptTxt !== "absent" && missingPrompt.test(text));
}

function businessName(summaries: PageSummary[], origin: string) {
  const known = summaries.find(page => page.organization)?.organization;
  if (known) return known;
  const title = summaries[0]?.title.split(/\s[|–—-]\s/).map(part => part.trim()).filter(Boolean).at(-1);
  return title || new URL(origin).hostname.replace(/^www\./, "");
}

function offersOf(page: PageSummary, fallback = "Product") {
  return page.offers.length ? page.offers.slice(0, 5) : [{
    name: page.h1[0] || page.title || fallback, price: null, currency: null, action: null,
  }];
}

const generators: Record<Kind, (context: Context, page: PageSummary) => SiteSnippet> = {
  organization({ origin, entry, name }) {
    const code = json({
      "@context": "https://schema.org",
      "@type": "Organization",
      "@id": origin + "/#organization",
      name,
      url: origin + "/",
      ...entry.description ? { description: entry.description } : {},
    });
    return {
      file: "organization.json", lang: "json", code,
      where: `Paste inside <head> on ${entry.url} as <script type="application/ld+json">…</script>. Add logo and sameAs if you have them.`,
    };
  },

  product({ name }, page) {
    const type = /\/services?\//i.test(new URL(page.url).pathname) ? "Service" : "Product";
    const missing = new Set<string>();
    const graph = offersOf(page, name).map(item => ({
      "@type": type,
      name: item.name,
      url: page.url,
      offers: {
        "@type": "Offer",
        "@id": page.url + "#" + (slug(item.name) || "offer"),
        url: page.url,
        ...item.price ? { price: item.price } : (missing.add("price"), {}),
        ...item.price && item.currency ? { priceCurrency: item.currency } : (item.price && missing.add("priceCurrency"), {}),
        availability: "https://schema.org/InStock",
        seller: { "@type": "Organization", name },
      },
    }));
    return {
      file: `jsonld/${pageSlug(page.url)}.json`, lang: "json",
      code: json({ "@context": "https://schema.org", "@graph": graph }),
      where: `Paste inside <head> on ${page.url} as <script type="application/ld+json">…</script>. Show the same name and price in the visible page.${missing.size ? ` Add ${[...missing].join(" and ")} if you know ${missing.size > 1 ? "them" : "it"}.` : ""}`,
    };
  },

  booking({ origin }, page) {
    const [item] = offersOf(page);
    const found = page.links.find(link => link.kind !== "contact");
    const verb = found?.kind === "cart" || found?.kind === "checkout" ? "Buy" : "Book";
    const href = found?.href ?? `TODO: ${origin}/book`;
    const price = item!.price ? `\n  <p>${escape(`${item!.price} ${item!.currency ?? ""}`.trim())}</p>` : "";
    const code = [
      `<section data-offer-id="${escape(slug(item!.name) || "offer")}">`,
      `  <h2>${escape(item!.name)}</h2>${price}`,
      `  <a href="${escape(href)}">${verb} ${escape(item!.name)}</a>`,
      `  <a href="TODO: ${escape(origin)}/terms">Terms</a>`,
      "</section>",
    ].join("\n");
    return {
      file: `links/${pageSlug(page.url)}.html`, lang: "html", code,
      where: `Place beside the price on ${page.url}. Use the same link as the Offer "url" in the page's JSON-LD.`,
    };
  },

  llms({ origin, entry, name, summaries }) {
    const lines = summaries.filter(page => page.status === "checked").slice(0, 20).map(page => {
      const label = page.title || page.h1[0] || new URL(page.url).pathname;
      const priced = page.offers.slice(0, 2).map(o => o.name + (o.price ? ` (${`${o.price} ${o.currency ?? ""}`.trim()})` : "")).join(", ");
      const note = priced || clip(page.description, 100);
      return `- [${label}](${page.url})` + (note ? ": " + note : "");
    });
    const code = [
      `# ${name}`, "",
      `> ${entry.description || `TODO: one sentence on what ${name} sells and who it serves.`}`, "",
      "## Pages", "", ...lines, "",
    ].join("\n");
    return { file: "llms.txt", lang: "text", code, where: `Save as ${origin}/llms.txt so it opens at that address.` };
  },

  sitemap({ origin, summaries }) {
    const urls = summaries.filter(page => page.status === "checked").map(page => `  <url><loc>${escape(page.url)}</loc></url>`);
    const code = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>\n`;
    return {
      file: "sitemap.xml", lang: "xml", code,
      where: `Save as ${origin}/sitemap.xml, add every other public page, and list it in robots.txt with: Sitemap: ${origin}/sitemap.xml`,
    };
  },

  robots({ origin, signals }) {
    const code = [
      "# Apply the default policy to current and future agents.",
      "User-agent: *",
      "Allow: /",
      "",
      "# Block low-value public paths only. Do not list secret paths.",
      "# Disallow: /search/",
      `Sitemap: ${origin}/sitemap.xml`,
    ].join("\n");
    return {
      file: "robots-additions.txt", lang: "text", code,
      where: `In ${origin}/robots.txt remove the Disallow rules for ${signals.blockedBots.join(", ")} and use one wildcard rule for all agents.`,
    };
  },
};

const findingKinds: Record<string, Kind> = {
  seller: "organization",
  identity: "product", offer: "product", price: "product", scope: "product", availability: "product", "price-conflict": "product",
  route: "booking", "route-conflict": "booking", terms: "booking",
  "llms-txt": "llms", sitemap: "sitemap", "robots-ai": "robots",
};

const fixKeywords: Array<[RegExp, Kind]> = [
  [/llms\.?txt/i, "llms"],
  [/sitemap/i, "sitemap"],
  [/robots|crawler|gptbot|claudebot|perplexity|google-extended/i, "robots"],
  [/organi[sz]ation|business name|seller|brand identity|company details/i, "organization"],
  [/\b(?:book|booking|checkout|check-out|cart|buy|purchase|call to action|cta)\b/i, "booking"],
  [/price|pricing|offer|product|service|schema|structured|json-?ld|catalog/i, "product"],
];

const siteRules = {
  "llms-txt": {
    category: "discovery", severity: "low", title: "No llms.txt for AI agents",
    fix: "Publish a short llms.txt that describes the business and lists the main pages.",
    retest: "Open /llms.txt on the live site and confirm it lists the same pages you want agents to use.",
  },
  sitemap: {
    category: "discovery", severity: "medium", title: "No sitemap found",
    fix: "Publish a sitemap.xml that lists every public product, service and category page.",
    retest: "Open /sitemap.xml and confirm each public page appears once.",
  },
  "robots-ai": {
    category: "discovery", severity: "high", title: "robots.txt blocks AI answer engines",
    fix: "Allow these crawlers. They fetch pages when ChatGPT, Claude, Perplexity, Gemini, Copilot or Google AI answer a buyer’s question, so a block means those answers can’t read or cite the site.",
    retest: "Open /robots.txt and confirm the crawlers are no longer disallowed on the listed paths.",
  },
  "robots-training": {
    category: "discovery", severity: "low", title: "robots.txt blocks AI training crawlers",
    fix: "This is a choice, not an error. Blocking training-only crawlers doesn’t stop answer engines from citing the site. Keep the block if you want it, and keep the search and user crawlers allowed.",
    retest: "Open /robots.txt and confirm the training rules are the ones you chose.",
  },
  "sitemap-dates": {
    category: "discovery", severity: "low", title: "Sitemap dates don’t show what changed",
    fix: "Set <lastmod> on each sitemap URL to the date its content last changed. Missing or identical dates give search and AI engines no signal about fresh pages.",
    retest: "Open the sitemap and check that updated pages carry recent, different dates.",
  },
} satisfies Record<string, Omit<SiteFinding, "id" | "urls" | "evidence">>;

/** Add site-level discovery findings and deterministic, prefilled code for every fix. */
export function addSnippets(input: {
  entry: string;
  summaries: PageSummary[];
  findings: SiteFinding[];
  signals: SiteSignals;
  fixes: AiFix[];
}) {
  const { summaries, signals } = input;
  const entry = summaries[0];
  const checked = summaries.filter(page => page.status === "checked");
  if (!entry || !checked.length) return { findings: input.findings, fixes: input.fixes, bundle: [] as BundleFile[] };
  const origin = new URL(input.entry).origin;
  const context: Context = { origin, entry, name: businessName(summaries, origin), summaries, signals };
  const bundle = new Map<string, BundleFile>();
  const make = (kind: Kind, page: PageSummary) => {
    const snippet = generators[kind](context, page);
    if (!bundle.has(snippet.file)) bundle.set(snippet.file, { file: snippet.file, lang: snippet.lang, code: snippet.code });
    return snippet;
  };
  const pageFor = (url?: string) => summaries.find(page => page.url === url && page.status === "checked")
    ?? checked.find(page => page.offers.length) ?? entry;

  const findings = [...input.findings];
  const site = (id: keyof typeof siteRules, evidence: string) =>
    findings.push({ id, ...siteRules[id], urls: [entry.url], evidence: [evidence] });
  if (signals.llmsTxt === "absent") site("llms-txt", "No readable /llms.txt was found.");
  if (signals.sitemap === "absent") site("sitemap", "No readable sitemap was found in robots.txt or at /sitemap.xml.");
  const where = (bot: string) => {
    const paths = signals.blockedPaths?.[bot];
    return paths?.length ? `${bot} (${paths.join(", ")})` : bot;
  };
  if (signals.blockedBots.length) site("robots-ai", "robots.txt blocks: " + signals.blockedBots.map(where).join(", ") + ".");
  const training = signals.blockedTrainingBots ?? [];
  if (training.length) site("robots-training", "robots.txt blocks: " + training.map(where).join(", ") + ".");
  const dates = signals.sitemapDates;
  if (dates && dates.urls) {
    if (!dates.dated) site("sitemap-dates", `None of the ${dates.urls} sitemap URLs read has a last-modified date.`);
    else if (dates.distinct === 1 && dates.dated > 20)
      site("sitemap-dates", `All ${dates.dated} dated sitemap URLs share the same last-modified date, ${dates.newest}.`);
  }
  findings.sort((a, b) => rank[a.severity] - rank[b.severity]);

  for (const finding of findings) {
    const kind = findingKinds[finding.id];
    if (!kind) continue;
    const pages = kind === "product" || kind === "booking" ? finding.urls.slice(0, 5) : [finding.urls[0]];
    const snippets = pages.map(url => make(kind, pageFor(url)));
    finding.snippet = snippets[0];
  }

  const fixes = input.fixes.filter(fix => !contradictsSignals(fix, signals)).map(fix => {
    const text = fix.title + " " + fix.why;
    const kind = fixKeywords.find(([pattern]) => pattern.test(text))?.[1]
      ?? findings.filter(finding => finding.urls.some(url => fix.pages.includes(url)) && findingKinds[finding.id])
        .map(finding => findingKinds[finding.id]!)[0];
    return kind ? { ...fix, snippet: make(kind, pageFor(fix.pages[0])) } : fix;
  });
  return { findings, fixes, bundle: [...bundle.values()] };
}
