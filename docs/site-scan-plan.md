# Site scan: how it works

The home page checks whether AI agents can **discover** a site, **list** its products or services with prices, and **buy** from it. The workshop at `/workshop/` is a separate single-page tool.

## What the visitor sees

Enter one public HTTPS URL. The report shows three verdicts (Discover, List, Buy), the checked pages and a list of fixes ordered by severity. Each fix has a plain explanation, the affected pages and, where possible, a code snippet with the file name and where to paste it. The visitor can copy a snippet, download it, **Download all fixes** as a ZIP, or open an email to a developer. The ZIP holds `report.bundle` plus a `README.md` that lists every fix. The email carries the first 1,800 characters of the code and says where the full code is.

When the model and the rules both report on the same file, one card shows the model's title and explanation with the rule finding's affected pages. Findings in the `discovery` category (`llms-txt`, `sitemap`, `robots-ai`) count toward Discover.

## Choosing pages

The [crawler](../src/site-crawl.ts) reads the entered page and the homepage, then fills the sample from the sitemap and links on the pages it has read, up to 20 pages in total (`PAGE_LIMIT`). [Discovery](../src/site-discovery.ts) ranks product, service, pricing and category pages ahead of other pages, takes turns across categories, strips tracking parameters and avoids repeated paths. Every scan also checks `/robots.txt`, `/llms.txt`, `/prompt.txt`, `/sitemap.xml`, `/.well-known/agent-card.json` (A2A), `/.well-known/mcp.json`, `/.well-known/ai-catalog.json`, `/openapi.json`, `/.well-known/oauth-authorization-server`, `/.well-known/oauth-protected-resource`, `/mcp/server-card`, `/ask`, WebMCP declarations in the page source, markdown mirrors and the HTTP status of a missing path outside that page budget; `report.signals` records whether each was found, absent or unverified.

- One site per job. Redirects must stay on the same site (a single `www` change is allowed) and follow that host's robots rules.
- Public HTTPS reads only. Skip restricted, private, transactional and noindex pages. Never send cookies, run scripts, submit forms or place an order.
- Up to 500 discovery candidates, three simultaneous fetches and bounded bytes per page, per metadata file and per job. Collection stops after 25 seconds, inside a 60-second function. Partial results are shown when possible.
- Pages that were not read are counted as "more links not checked". They do not establish the size of the catalog.

## Analysis

1. [Rule checks](../src/site-evidence.ts) compare visible facts with JSON-LD, check for buying links, terms and availability, and read `llms.txt`, the sitemap and AI crawler rules. Each finding has a category (`catalog`, `journey` or `discovery`), severity, evidence, a fix and a retest step. They separate an observed conflict from a fact that could not be verified.
2. When `NEXUS_API_KEY` is configured, [Nexus](../src/site-nexus.ts) judges Discover, List and Buy by default, using one call with a bounded prompt built from page summaries, findings and site signals. It returns verdicts with short summaries and fix titles and explanations (`aiFixes`). Send `"nexus": false` to skip it. The server validates the reply, and the report is `analysis: "nexus"`.
3. Without a key, or if the model is over budget, times out, returns an invalid reply or the daily limit is reached, the report uses rule-based verdicts and findings (`analysis: "rules"`). Rules always run, so a model outage never removes verified findings.
4. [Snippets](../src/site-snippets.ts) are generated from the pages read: organization, product and booking JSON-LD, `llms.txt`, `sitemap.xml` and a wildcard `robots.txt` policy. Findings and AI fixes get a snippet where one applies, and `bundle` collects each distinct file once.
5. [The standard checklist](../src/agentready-standard.ts) evaluates the AgentReady v2.0.1 requirements (`AR-FIND-*`, `AR-READ-*`, `AR-ACT-*`) against the crawl evidence and signals. `report.standard` lists each check with its level, status and evidence, and reports whether every applicable MUST passes.

Page text is untrusted. The home page renders everything from the report with `textContent` and the ZIP file names are sanitized.

## Spending controls

There is one model call per review. It sends at most 10,240 prompt tokens and allows 800 completion tokens.

| Reservation per review | Microdollars |
| --- | ---: |
| One model call at the planning tariff (US$5 and US$20 per million input and output tokens) | 67,200 |
| Retrieval, compute and transfer allowance | 50,000 |
| Contingency | 30,000 |
| **Total** (the application rejects any configuration above US$0.20) | **147,200** |

Before a paid call, one store transaction reserves the amount against the review, the visitor, the domain and the daily service budget (`SITE_NEXUS_DAILY_LIMIT`, at most 150). Timeouts and failures keep the reservation. A provider overrun blocks further calls for 30 days through a shared stop key. Set `SITE_NEXUS_DAILY_LIMIT=0` to suspend model calls. Production logs contain random job IDs, timing, bytes, cache status, model, usage and cost, and no website content. The reservation is an application control, not an invoice cap, so also set a provider spending limit.

## Store and caching

Site checks need a shared store ([site-store.ts](../src/site-store.ts)). Production requires `KV_REST_API_URL` and `KV_REST_API_TOKEN` (Upstash Redis) and answers "temporarily unavailable" without them. Local development and previews use an in-memory store.

- The page sample for an origin is kept for 24 hours. An alternate start page does not widen it.
- A shared lock allows one crawl per site at a time. Complete reports are cached for up to ten minutes, honoring shorter origin cache rules. The analysis mode is part of the cache key. Private or incomplete reports are never reused.
- A verified model review is reused for six hours when the evidence, links and prompt version match.
- Visitor limits: 12 site checks per 10 minutes, five model reviews per hour, four reviews per hour per domain.

## Workshop page reader

`GET /api/page?url=` ([page-read.ts](../src/page-read.ts)) reads one public page and returns its offers. It uses JSON-LD first, then microdata, then headings and visible prices from the page text (`source: "page-text"`). Text read from cards often includes review ratings and variant labels, so a scraped description that starts with a rating or is shorter than 12 characters is dropped.

The workshop shows the first eight offers and a "Show all N offers" button. A customer search puts an offer under "An agent would return" when it matches the query and has a price. Offers found only in page text are returned with the note "Text only — price may be misread". "An agent would miss" holds matching offers with no price or with links or prices behind scripts. Offers that do not match the query are only counted.

## Validation

Automated tests cover page limits, robots, redirects, privacy, timeouts, concurrent scans, quota exhaustion, malformed model replies, changed evidence, snippet generation, the home page and the workshop. Run `npm test`.
