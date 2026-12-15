# Agent Ready

**AI readiness for your website and A2A agents.** Paste a website address and
Agent Ready tells you what AI assistants and agents can and cannot do with it.
It then writes the fixes in seconds with [Fireworks Nexus](https://fireworks.ai/):

- `llms.txt`: a Markdown map of the site for AI assistants
- `.well-known/agent-card.json`: an A2A 1.0 Agent Card, checked by an A2A validator and repaired once if it fails
- `webmcp-tools.js`: read-only [WebMCP](https://github.com/webmachinelearning/webmcp) tools that browser agents can call through your page
- `listing.md`: a draft listing for the [StellarFirm Marketplace](https://stellarfirm.ai/marketplace)

You can then do one of three things: install the files yourself, have StellarFirm install them
for you, or download a step-by-step plan. When the site passes, one link opens the StellarFirm
publisher with your domain filled in, so you can list your A2A agent, WebMCP page or tool.

## Free workshop and engineer handoff

The [offline workshop](https://agent-ready-phi-one.vercel.app/workshop/) builds and verifies a local website-kit draft without an account, API key, or hosted model. It uses fictional examples or owner-authorized public HTML snapshots. Browser tools are read-only and nothing publishes changes. The workshop source is under `public/workshop/` with its accompanying MIT terms; the existing site and API remain Apache-2.0.

Download a ZIP with your findings and code, or review an email draft with the ZIP attached. The browser does not send anything. Hosted Nexus generation remains a separate feature.

The hosted free planner is available as `get_agent_ready_plan` through WebMCP and as a separate [A2A Agent Card](https://agent-ready-phi-one.vercel.app/.well-known/agent-card.json). It returns guidance only and does not scan or change a site.

## Who it is for

Small businesses and SaaS teams who want AI assistants to cite them and agents to use them,
and agent builders who want their A2A agent to be discoverable and listed.

## What it checks

| Section | Checks |
| --- | --- |
| Readable page | title, meta description, one H1, readable text before scripts, links, canonical URL |
| Discovery | robots.txt rules for 11 AI crawlers and assistants, `llms.txt`, sitemap, JSON-LD, Markdown for `Accept: text/markdown` |
| A2A agent | Agent Card at `/.well-known/agent-card.json`, valid A2A 0.3 or 1.0, anonymous text tasks over JSON-RPC |
| WebMCP and MCP | tools registered with `document.modelContext` or declarative `toolname` forms, MCP discovery |

The scan only fetches public HTTPS addresses. Every connection checks DNS at connect time and
refuses private, loopback and reserved addresses. Redirects must stay on the same site, and every
response has size and time limits.

## How it uses Nexus

All file generation goes through Fireworks Nexus at its OpenAI-compatible endpoint
(`https://api.fireworks.ai/inference/v1`). By default the model is `auto`: Nexus Auto picks a
model for each request. The four files are generated at the same time, and the page streams each
one live, showing which model Nexus picked, tokens per second and total time. In a test run on
stellarfirm.ai, Nexus Auto sent the long `llms.txt` to DeepSeek V4.1 Flash and the short listing to
GLM 5.3 Flash. All four files were done in about 11 seconds on standard endpoints.

A Nexus key only accepts the Nexus router (`auto`, `nexus` or `firerouter`) and Claude and GPT
models. Pinned open-weight IDs, Ultra-fast ones included, are refused. Ultra-fast comes through
`auto`: once Fireworks enables it on the Nexus account, the same calls run on the Ultra-fast
open-weight endpoints with no code change. With a Fireworks platform key instead, `NEXUS_MODEL`
can pin an Ultra-fast router such as
`accounts/fireworks/routers/deepseek-v4p1-flash-1017-ultrafast`.

Agent Card generation is a small agent loop. The draft goes through the A2A validator in
`src/core/card.ts`. If the validator rejects it, its error goes back to Nexus for one repair.

## Run it

Use Node.js 22.22 or later.

```sh
npm install
npm run build
npm test
cp .env.example .env   # add your Nexus key
npm start              # http://localhost:8787
```

The command line:

```sh
node dist/cli.js scan https://your-site.com          # JSON report, no model call
node dist/cli.js fix https://your-site.com --out out # writes the files and PLAN.md
```

API: `GET /api/scan?url=` returns the report, a Markdown plan and the StellarFirm links.
`POST /api/generate` with `{"url": "..."}` streams generation events as server-sent events.
The home page also registers a WebMCP tool, `check_ai_readiness`, so browser agents can run the scan.

## Configuration

| Variable | Meaning |
| --- | --- |
| `NEXUS_API_KEY` | Your Fireworks Nexus key (`fw_...`). Without it, scans work and generation is off. |
| `NEXUS_MODEL` | `auto` by default (Nexus Auto). A Nexus key accepts only the router; a Fireworks platform key accepts any model or router id. |
| `STELLARFIRM_URL` | `https://stellarfirm.ai` by default. Points the listing links elsewhere, for example staging. |
| `PORT`, `TRUST_PROXY` | Server port, and whether to trust `X-Forwarded-For` for rate limits. |
| `GENERATE_HOURLY_LIMIT`, `GENERATE_DAILY_LIMIT` | Generations for everyone together, per running instance: 30 an hour and 150 a day by default. |

## Spend guard

Scans cost nothing but bandwidth. Every paid Nexus call comes from a generation, so the limits sit there:

- A visitor gets 3 generations an hour and 20 scans every 10 minutes.
- Everyone together gets `GENERATE_HOURLY_LIMIT` and `GENERATE_DAILY_LIMIT` generations, and at most 4 run at once.
- A site generated in the last 6 hours is replayed from memory with no Nexus call and no quota used.
- Each file is capped at 3,000 output tokens, so one generation is at most 5 calls.

The counts live in memory, so each running instance keeps its own. The hard stop is a spending limit on your Nexus account.

## Deploy on Vercel

`vercel.json` serves `public/` as static files and runs `/api/*` through `api/index.js`, the same handler as the local server. Set `NEXUS_API_KEY` as a Vercel environment variable, then run `vercel deploy --prod`.

## Limits

- The WebMCP check reads the page and its first 12 same-site scripts. Tools registered by code loaded later are missed.
- A generated Agent Card describes the agent a site could offer. Its `/a2a` endpoint must exist before anyone can hire it. Host the agent yourself, or let StellarFirm run it and serve the card.
- Generated files are drafts. Review them before you publish them.
- Listing on StellarFirm needs a StellarFirm account and domain verification. A person reviews every listing.

## Buildathon notes

Built for the Fireworks Ultra-fast Buildathon, December 14 to 20, 2026, Startup track.

- **Prior work.** `src/core/` (the page checker and the A2A Agent Card validator) comes unchanged
  from StellarFirm's Apache-2.0 tools; see [NOTICE](NOTICE). Everything else was written during
  the buildathon: the safe fetcher, the four-part scan, the Nexus client, the generators and card
  repair loop, WebMCP rendering, the plan, the StellarFirm links, the web app and the CLI.
- **AI assistance.** Written with an AI coding agent (Claude Code), with later work run through
  Fireworks Nexus (`nexus claude`). We can explain every part of the implementation.

## License

[Apache License 2.0](LICENSE). See [NOTICE](NOTICE).
