# Agent Ready

Agent Ready checks whether AI agents can discover a website, list its products or services with prices, and buy from it. Enter a public HTTPS site and get a report with three verdicts (Discover, List, Buy), a prioritized list of fixes and ready-to-paste code for each fix.

- **Home (`/`)** runs the site check and renders the report. Fixes come with code snippets you can copy, download as a ZIP or email to a developer.
- **Workshop (`/workshop/`)** reads one page, lists the offers an agent could extract, simulates a customer search and produces a developer kit (JSON-LD and `llms.txt`).
- **Seller sandbox (`/merchant/`)** is a fictional bike shop used for demos and tests.
- **A2A, CLI and generation APIs** expose single-page checks to other agents and tools.

## How a site check works

1. The server reads the entered page, the homepage and further pages found through the sitemap and the site's navigation links, up to 20 pages in total (`PAGE_LIMIT` in `src/site-crawl.ts`). It respects `robots.txt`, reads public HTML only, never runs page scripts and skips private, transactional and noindex pages.
2. Rule checks compare visible prices and structured data, look for buying links and terms, and check `llms.txt`, the sitemap and AI crawler rules in `robots.txt`.
3. When `NEXUS_API_KEY` is set, Fireworks Nexus judges Discover, List and Buy by default and writes the fix titles and explanations. Without a key, or when Nexus is unavailable, over budget or times out, the report falls back to the rule-based verdicts. `report.analysis` is `"nexus"` or `"rules"`.
4. Snippets for each fix (JSON-LD, `llms.txt`, `sitemap.xml`, `robots.txt` changes) are generated from the pages that were read. `report.bundle` holds the files for **Download all fixes**, which adds a `README.md` listing every fix.

The page sample is fixed for 24 hours per site, and complete reports are cached for up to ten minutes. Details, limits and spend controls are in [docs/site-scan-plan.md](docs/site-scan-plan.md).

## Run locally

Use Node.js 22.22 or later.

```sh
npm ci
npm run build
npm start          # http://localhost:8787/
```

`npm run dev` builds and starts in one step. Without `KV_REST_API_URL` and `KV_REST_API_TOKEN` the site check uses an in-memory store (outside production). Without `NEXUS_API_KEY` the check uses rules only.

### Command line

```sh
node dist/cli.js scan https://example.com
node dist/cli.js retest https://example.com/services --baseline offers.json
node dist/cli.js fix https://example.com --only llms,webmcp --out out
```

`scan` prints a single-page JSON report. `retest` compares a page with an approved baseline and exits with status 1 on changes. `fix` writes `PLAN.md` and drafts with the configured model.

## API

| Endpoint | Behavior |
| --- | --- |
| `POST /api/site-scan` | Body `{"url":"https://example.com/"}`, optionally `"nexus": false` to skip the model. Returns the site report as JSON, or send `Accept: application/x-ndjson` to stream `progress`, `result` and `error` events. |
| `GET /api/page?url=…` | Reads one public page for the workshop. Returns `{ url, origin, title, offers, signals }`. Each offer has a name, description, price, currency, link and `source` (`json-ld`, `microdata` or `page-text`). |
| `GET /api/scan?url=…` | Single-page report, evidence hash, Markdown plan and links. Add `&refresh=1` for a fresh scan. |
| `POST /api/generate` | Streams server-sent events for hosted drafts (`llms`, `webmcp`, `agent-card`, `listing`). Needs `url` and the reviewed `evidenceHash`. |
| `GET /api/status` | Available draft types and model availability. |
| `POST /api/a2a` | A2A JSON-RPC `SendMessage` (`A2A-Version: 1.0`) using the [agent card](public/.well-known/agent-card.json). Send a public URL for a single-page check or `hello` to test the connection. |

The site report contains `pages`, `findings` (each with a `category` of `catalog`, `journey` or `discovery`, severity, evidence and an optional `snippet`), `pillars`, `aiFixes`, `bundle`, `analysis`, `model`, `more` and `checkedAt`.

## Configuration

Copy [.env.example](.env.example) to `.env`. Keep keys on the server.

| Variable | Purpose |
| --- | --- |
| `NEXUS_API_KEY`, `NEXUS_MODEL` | Fireworks Nexus key and model (default `auto`). Enables model judging of site checks and hosted generation. |
| `PORT`, `TRUST_PROXY` | Port (default 8787). Enable proxy headers only behind a trusted proxy. |
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` | Upstash Redis store for site checks. Required in production. Local development falls back to memory. |
| `SITE_NEXUS_DAILY_LIMIT` | Model-judged site checks per 24 hours across instances, 0 to 150. Default 150. Use 0 to suspend model calls. |
| `GENERATE_HOURLY_LIMIT`, `GENERATE_DAILY_LIMIT` | Hosted generation requests per instance (30 and 150). |
| `STELLARFIRM_URL` | Base for optional listing and installation links. |

Each instance allows 20 scans per 10 minutes per visitor. On Vercel, [vercel.json](vercel.json) serves `public/` and routes API calls to [api/index.js](api/index.js).

## Tests

```sh
npm test            # vitest, includes jsdom tests for the home page and workshop
npm run typecheck
```

## License

[Apache License 2.0](LICENSE) · [Notices](NOTICE) · [Workshop MIT license](public/workshop/LICENSE.txt)
