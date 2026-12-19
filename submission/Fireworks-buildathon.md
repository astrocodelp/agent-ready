# Fireworks Ultra-fast Buildathon entry

**Deadline: Sunday, December 20, 8:59 PM Pacific (Dec 21, 04:59 UTC).** Submit from the [Buildathon dashboard](https://ultra-fast-buildathon.fireworks.ai/dashboard), signed in with the email you registered with.

This sheet is separate from the Create AI Agents competition material in [README.md](README.md). The ElevenLabs files there are **not** for this entry: AI-generated voiceovers make a Buildathon submission ineligible.

## Project details

| Field | Answer |
| --- | --- |
| Project name | Agent Ready |
| Description (166 of 180 characters) | Site owners can't tell if AI agents can find, price and buy their offers. Agent Ready scans 20 pages, judges them with Fireworks Nexus and ships ready-to-paste fixes. |
| Public GitHub repository | https://github.com/astrocodelp/agent-ready (public, checked Dec 19) |
| Live project URL | https://agent-ready-phi-one.vercel.app/ (returned 200, checked Dec 19) |

Alternative description (173 characters): *AI agents miss prices, offers and buy links on business sites. Agent Ready scans 20 pages with Fireworks Nexus and gives owners ready-to-paste fixes: JSON-LD, llms.txt, A2A.*

## Team, track and tools

- Track: **Startup** if the startup verification was completed by Dec 18, 20:00 UTC; otherwise it is reassigned to **Indie**.
- Model category: **Open only** if every model call went through Nexus Auto. Choose **Open + closed** if you also used a closed model, including the coding agent's model.
- Coding agent: Claude Code.
- Every teammate must choose the same track and model category.

## Per builder

**Nexus usage note** (edit to match what you actually did):

> Agent Ready calls Nexus Auto (`model: auto`, `https://api.fireworks.ai/inference/v1`) at runtime. For each 20-page website scan, up to three bounded Nexus calls judge whether an agent can Discover, List and Buy from the site, rank the findings and write the fix titles and explanations. The rules-only fallback runs when Nexus is unavailable or over budget. I also used Nexus during build week while developing and testing these prompts against real sites.

**Screenshots** (from your registered Nexus account, with the Account ID visible; hide API keys, email and billing details):

1. Analytics → Usage: build-week dates, total tokens and model names.
2. Savings: last 7 days of savings and spend.

**Social profiles:** LinkedIn, X and Discord. Mark any you don't have.

Then select **I'm ready to submit**. When every teammate is ready, one person selects **Submit**.

## Demo video script (about 4 minutes, your own voice)

Record the screen with your voice live. Aim for 4 minutes; recording stops at 5. You may speak your native language. Use a real site such as `https://stellarfirm.ai` for the live run.

**0:00–0:40 · The problem and who it affects**

> I'm Vasileios, and this is Agent Ready. More and more customers ask an AI assistant to find and buy things for them. But most business websites were built for people, not agents. The price is in an image, the structured data is stale, there's no llms.txt, and the buy link is buried. The owner has no idea the agent gave up. Agent Ready is for small business owners and the developers and agencies who maintain their sites.

**0:40–1:40 · Design, and how I used Nexus with my coding agent**

> I built it this week with Claude Code as my coding agent and Fireworks Nexus as the model. When you enter a URL, the server reads up to 20 public pages: the homepage, the sitemap and the navigation. It respects robots.txt and never runs page scripts. It also checks discovery files: robots.txt, llms.txt, sitemap, the A2A agent card, MCP and WebMCP.
>
> Rule checks compare visible prices with structured data and look for buying links. Then Nexus Auto judges three things: can an agent Discover the business, List its offers and Buy? It ranks the findings and writes the explanations. Each scan has a fixed budget of up to three Nexus calls, and if Nexus is unavailable it falls back to rules only.

**1:40–3:20 · Live run with a real input**

> Let's scan a real site. *(Enter `https://stellarfirm.ai`, start the scan.)* You can see the progress as it reads each page. *(Wait for the report.)* Here's the verdict for Discover, List and Buy, and this report was judged by Nexus. *(Point to the analysis label.)* Let's open a finding. *(Open one.)* It shows the exact URLs and the evidence, and here's the code to fix it: JSON-LD, llms.txt or a robots.txt change. *(Choose Download all fixes.)* One ZIP to hand to a developer, with a README listing every fix.

**3:20–3:50 · "My favorite feature about Fireworks Nexus is…"**

> My favorite feature about Fireworks Nexus is Nexus Auto routing. In Agent Ready I just send `model: auto`, and Nexus picks the model for each review, fast enough to judge a 20-page scan while the user watches, without me tuning a model per task.

*(Edit this sentence to your honest favorite feature, with a real example from your build.)*

**3:50–4:00 · Close**

> Agent Ready: find and fix what AI agents miss. Try it free at agent-ready-phi-one.vercel.app.

## Checklist before Submit

- [ ] Scan `https://stellarfirm.ai` on the live site once more and confirm the report says it was judged by Nexus.
- [ ] Record the video in your own voice, then pick one take.
- [ ] Take the two Nexus screenshots.
- [ ] Confirm the track and model category with every teammate.
- [ ] Optional: complete the Developer Feedback Nexus reset challenge.
- [ ] Questions: submission office hours Sun, Dec 20, 18:00 UTC, or [Discord](https://discord.gg/fireworks-ai).
