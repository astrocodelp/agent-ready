# A free check of up to 20 public pages

**Pilot proposal · 16 December 2026**

[Live one-page check](https://agent-ready-phi-one.vercel.app/) · [Business plan](../submission/Business-plan.md) · [Cost model](../submission/Scan-economics.xlsx)

A merchant should be able to answer one question after a scan. **Which offers would a buyer’s agent struggle to find, price or buy, and what should we fix first?** Keep the existing Agent Ready service and its A2A identity. Give it a coordinator, two specialist reviewers and one editor. Use code to collect and verify facts. Use Nexus only when it improves the explanation within a hard US$0.20 limit for the entire search.

## What the merchant sees

1. Enter one permitted public HTTPS URL. Choose **Check this page** or **Check up to 20 pages free**. A separate opt-in explains which public facts would go to Fireworks for analysis. The free report works without it.
2. See the selected URLs, the time of the check and the reason for each skip. Report progress as pages arrive. An illustrative result might read **18 checked · 2 unavailable · 47 more links found**. A link count is a discovery count. The site may contain more pages.
3. Start with up to three fixes ranked by impact on a buyer, then inspect every affected URL. For example, show a product’s visible price, conflicting structured price, where each came from and how to verify the correction. Distinguish an observed mismatch from missing evidence or an untested destination.
4. Save the evidence and rerun a single page after a change. If the owner wants broader coverage, offer [Request a quote](https://agent-ready-phi-one.vercel.app/request/) and [Service terms](https://agent-ready-phi-one.vercel.app/service-terms/). A one-time review of 21–100 total pages would cost US$149 including a focused retest. Quote larger catalogs individually. Offer a forward deployed engineer for implementation at any size. No automatic charge or paid crawl.

## Choose a useful sample

Today the [scanner](../src/scan.ts) can make up to 19 reads on one page, including linked scripts and site-level checks. Running it 20 times could make 380 requests before redirects. Instead, introduce a site mode with the following limits.

- **Choose pages once.** Include the submitted page and the homepage if distinct. Fill the remaining 18 or 19 slots from same-origin links and a bounded sitemap. Prefer product and service detail pages, then relevant pricing and category pages. Give each category a turn before taking more from the same template. Use a stable URL order to break ties. Never pad a short catalog.
- **Count unique pages.** Strip fragments and tracking parameters, skip ambiguous or sensitive query strings, and collapse equivalent same-origin canonical URLs and duplicates. Keep distinct product variants where the public offer differs. Cap discovery at 500 candidate URLs. Sample at most 20 HTML targets, including failed attempts. A sitemap or robots file uses the network budget but does not count as a catalog page.
- **Keep access public and read-only.** Apply [public fetch protections](../src/fetcher.ts) on every hop. Respect path-specific robots rules, skip private, signed, noindex and transactional pages, and stop on ambiguous permissions. Never execute scripts or follow purchase actions. No cookies, credentials, form submissions, bookings or payments. Treat page text as untrusted data.
- **Share limits.** Fetch discovery resources once per origin. Read HTML only for child pages. Start with three concurrent requests per origin, 32 total requests including redirects and metadata, 512 KiB per HTML page and 12 MiB across all decoded responses. Allow 25 seconds for discovery and collection, 40 seconds overall within the [60-second function limit](../vercel.json). Cancel remaining work at the deadline. Identify truncated or blocked pages as incomplete and show any usable results.

## Keep the agent team small

| Role | Work for the whole search | Maximum model input / output tokens |
| --- | --- | ---: |
| Coordinator and verifier | Select URLs, parse HTML and JSON-LD, compare published facts, group identical issues and assign evidence IDs. Validate the final report. | 0 / 0 |
| Catalog reviewer | Identify patterns across product names, offer scope, prices and currencies. Cite the affected evidence IDs. | 7,000 / 1,200 |
| Buyer journey reviewer | Flag unclear booking, quote or purchase routes and missing terms references using observed links. | 7,000 / 1,200 |
| Report editor | Rank up to three fixes and explain a retest for each. | 4,000 / 1,200 |

Run the two reviewers in parallel. Give them only compact, redacted public facts. The editor receives validated findings. Each model gets one call at most and no tools. The coordinator removes unsupported claims and supplies the source values and URLs itself. A timeout, invalid response or missing budget leaves the rule-based report available. No reviewer can authorize a purchase or change a buyer’s budget decision.

Keep browser code review separate. Files, pasted text, GitHub content, database migrations, credentials and buyer data never enter the site scan, model prompts or shared cache. The existing [optional artifact generator](../src/generate.ts) stays a separate user action. The scan must never trigger it or its retries.

## Enforce US$0.20 on a cold search

| Variable cost | Maximum per search |
| --- | ---: |
| Model calls, including any billed reasoning and prompt overhead | US$0.12 |
| Retrieval, compute, transfer, storage and cache operations | US$0.05 |
| Contingency for metering differences | US$0.03 |
| **Total for up to 20 pages** | **US$0.20** |

At [Fireworks’ Kimi K3 Standard rates](https://fireworks.ai/pricing) of US$3 per million input tokens and US$15 per million output tokens, 18,000 uncached input tokens and 3,600 billed output tokens would cost **US$0.108**. This example assumes no credits or cache discounts. [Nexus Auto](https://docs.fireworks.ai/nexus/auto) can select a different model. Confirm eligible routes, modes, credit coverage and maximum billable usage on the actual account before enabling calls. The infrastructure allocation also needs measurement.

1. Reserve the worst-case cost in a shared ledger before starting any paid operation. Use integer microdollars and atomic updates against the search ID, daily service budget and client quota. Price the most expensive permitted route. Count system instructions, reasoning, failed attempts and any provider overhead. Disable automatic retries and additional tools.
2. Fit prompts to the remaining allowance before sending them. If a route, price, output limit or usage bound cannot be verified, skip Nexus. If infrastructure cannot be bounded, serve an eligible cached report within budget or stop before starting a new scan.
3. Record the route, token counts, elapsed time, bytes, cache status and actual cost without retaining page text in logs. Keep the reservation for missing usage even after cancellation. Reconcile [reported usage](https://docs.fireworks.ai/nexus/metrics) against billing. Pause paid calls on any unexplained overrun.

## Cache reports without hiding price changes

The [server](../src/server.ts) currently caches eligible scans in one process for ten minutes and validated draft batches for six hours. The [website form](../public/app.js) requests a fresh scan on submit. Site mode needs shared storage so simultaneous visitors and different server instances can reuse work.

- Fix the free selection for 24 hours from the first request per domain. Store the selected public URLs under the normalized domain with an expiry time. A different entry URL cannot open another 20 slots. Offer a fresh single-page check for a URL outside that sample. Keep separate client and domain rate limits.
- Let identical requests share one active job. Cache complete, eligible public reports for up to ten minutes, honoring shorter origin limits. Include the selected URLs, origin, locale, scan version and analysis consent in the key. Restrict any nonpublic or customer-specific work to its owner. Never share private, no-store, failed or partial responses.
- Revalidate changed pages using ETag or Last-Modified where supported. Reuse an analysis for up to six hours only when the evidence hashes, prompt, model, route and policy versions match. Changing a price, currency, scope, terms or destination invalidates dependent findings.
- Keep buyer matching, A2A rechecks and explicit retests fresh. Never use a cached site summary for a buying decision. A retest bypasses the report cache and still observes limits.

## Rollout and acceptance tests

1. **Start with code-only reports.** Test sites with 0, 1, 20, 21 and 100+ eligible pages. Verify the landing page and product mix, deduplication, blocked redirects, oversized pages, malicious text and partial timeouts. Never exceed a limit or claim coverage for an unread page.
2. **Prove cache and cost controls.** Simulate concurrent identical searches, lost usage, provider errors, expensive routes, stale prices and cache eviction. Require one job per identical request group, zero stale buyer decisions and no search over US$0.20. Verify the worst case against measured hosting costs before opening the pilot.
3. **Compare the reviewers with the baseline.** On five consenting merchant sites, have owners score whether the top three fixes are correct and actionable. Compare review time, missed issues, unsupported claims, cost and latency. Enable Nexus only if it improves prioritization or review time without losing accuracy or exceeding the cap.
4. **Test demand.** Measure scans, additional pages requested, accepted quotes, payments, retests and engineering engagements separately. For paid jobs, agree on the page list, invoice and timing first. Run up to five fresh 20-page batches and one retest of up to 20 pages within 14 days. Revisit pricing if delivery regularly exceeds 45 minutes.
