# A free check of up to 20 public pages

[Try the site scan](https://agent-ready-phi-one.vercel.app/#scanner) · [Business plan](../submission/Business-plan.md) · [Pricing model](../submission/Scan-economics.xlsx)

## What the merchant sees

Choose **Up to 20 pages**, then enter one permitted public HTTPS URL. Agent Ready looks first for products and services and returns up to three priority fixes followed by the remaining findings. Expand an issue for affected URLs, example evidence and retest steps. The report lists each page and explains any skips. Additional links are candidates. They do not establish the size of the catalog.

Choose **Let Nexus prioritize fixes** to request a second opinion on which problems matter most. This option starts unchecked. Only issue types, priority levels and page counts go to Fireworks. The website check works without it. A downloadable JSON report records the check time and whether the report or ranking came from cache.

[Request a quote](https://agent-ready-phi-one.vercel.app/request/) for a US$149 review of 21–100 total public pages on one site. An engineer recommends up to three fixes and retests up to 20 pages once within 14 days. Larger reviews require an individual quote. A forward deployed engineer can implement and maintain changes at any site size. No scan creates an order or charge. [Service terms](https://agent-ready-phi-one.vercel.app/service-terms/)

## Choosing pages

The [crawler](../src/site-crawl.ts) counts the starting page and homepage within the 20 attempts. On a new sample it reads the applicable robots rules, public links and a bounded sitemap. [Discovery](../src/site-discovery.ts) prioritizes product and service details, pricing, categories and other commercial landing pages. It takes turns across categories, strips tracking parameters, rejects arbitrary query strings and avoids repeated paths.

- One site per job. Check permissions on redirects. A single initial change between the bare domain and its www alias requires the new host’s robots rules. Keep independent sites separate in cache.
- Public HTTPS reads only. Skip restricted, private, transactional and noindex pages. Never send or retain cookies, execute scripts, submit a form or place an order. If an anonymous response sets a cookie, accept HTML only when explicitly public and independent of credentials. Never cache that report.
- Up to 500 discovery candidates, three simultaneous fetches and 32 requests including redirects and metadata. Allow 1.5 MiB for an HTML page, 512 KiB per metadata file and 12 MiB across the job. Stop collection after 25 seconds. The overall target is 40 seconds inside a [60-second function](../vercel.json). Show partial results when possible.
- [Evidence checks](../src/site-evidence.ts) compare visible facts and JSON-LD. They distinguish an observed conflict from a fact they cannot verify. Page scripts, real-time availability and purchase outcomes must be tested separately.

## Working with Nexus

The existing Agent Ready service coordinates three optional [review roles](../src/site-nexus.ts). A catalog reviewer and a buyer journey reviewer independently rank relevant issues in parallel. Each skips an empty issue list. The editor selects up to three priorities from their choices. The server validates every selection and gives high-severity conflicts precedence. Models can return only references to observed issues. Source values, fixes and retest instructions come from checked rules.

There are no model tools, automatic retries or follow-up calls. Missing credentials, unavailable quota, a timeout, invalid selections or missing usage produce the rule-based report. Local source files, private code, raw HTML, page titles and URLs never enter ranking prompts. Separate hosted artifact generation has its own explicit action and limits.

## Spending controls

| Variable cost | Reservation per search |
| --- | ---: |
| Up to three requests, each limited to 512 prompt and 64 completion tokens | US$0.1152 |
| Retrieval, compute, transfer and cache allowance | US$0.0500 |
| Contingency | US$0.0300 |
| **Maximum application reservation** | **US$0.1952** |

The application rejects model configurations whose reservation would exceed **US$0.20 for the whole search**. It uses integer microdollars. The stress case assumes US$50 per million input tokens and US$200 per million output tokens. Each call reserves 512 × 50 + 64 × 200 = 38,400 microdollars. The [Fireworks API](https://docs.fireworks.ai/api-reference/post-chatcompletions) receives explicit input and output limits. No savings from credits or caching are assumed.

These rates are conservative planning limits above the [published serverless prices](https://fireworks.ai/pricing). [Nexus Auto](https://docs.fireworks.ai/nexus/auto) chooses the serving model. The API reports cost after the call. The reservation is an application control, not a contractual invoice cap from Fireworks or [Vercel](https://vercel.com/docs/functions/usage-and-pricing). Keep the key limited to Fireworks routes, reconcile usage with provider billing and review the rates when provider settings change. The workbook models a separate hypothetical token workload and uses US$0.20 for every batch.

Before the first paid request, one [Redis transaction](../src/site-store.ts) reserves the full three-call allowance against the search ID, visitor, domain and daily service budget. Timeouts and failures retain the reservation. An overrun blocks further ranking calls for 30 days using the shared stop key. Set `SITE_NEXUS_DAILY_LIMIT=0` to suspend new calls indefinitely. Production logs contain random job IDs, timing, bytes, cache status, model, usage and microdollar cost. They exclude website content.

## Shared caching and retesting

- The [site scanner](../src/site-scan.ts) keeps a public sample per origin for 24 hours. An alternate start page does not expand the sample. Unlisted input URLs and their private links stay outside other visitors’ results. Temporary failures can be retried within the selection.
- A shared lock limits concurrent jobs for a site. Complete eligible reports last up to ten minutes, honoring shorter origin cache rules. Model consent, sample, origin and version are part of the key. Private or incomplete reports are never reused.
- New HTML is read after report expiry. Only verified rankings can be reused for six hours after the visible and structured evidence, links, prompt version and route configuration match. Script nonces alone do not invalidate an otherwise identical ranking.
- **Retest this page** bypasses the website cache. A2A discovery, buyer budget matching and rechecks still use fresh single-page observations. A site report never approves a purchase.

## Validation

Automated tests cover page limits, product selection, robots, redirects, privacy, timeouts, concurrent scans, quota exhaustion, malformed provider replies and changed evidence. The [API tests](../src/site-scan.test.ts) exercise both JSON and streamed reports. The next business check is to compare merchant ratings of the top fixes with and without Nexus, then measure quote requests, accepted reviews and actual engineering time.
