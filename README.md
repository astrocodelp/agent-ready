# Agent Ready

Make your company easy for AI agents to find and your services easy to buy. Agent Ready compares the offer a customer sees with the one a buyer’s agent reads. It checks the seller, scope, price, currency, terms and next step. A business can fix the page and replay the same buyer requests before each release.

[Check a public page](https://agent-ready-phi-one.vercel.app/#scanner) · [Review code locally](https://agent-ready-phi-one.vercel.app/#code-review) · [Watch the buyer and seller walkthrough](https://drive.google.com/file/d/1Ay6y8eFSLhYo2pYf5ROhEn9N2Mm2PFN1/view)

## Check up to 20 pages free

Choose **Up to 20 pages**, enter a public website you can review and select **Check site**. Agent Ready looks first for the homepage and product, pricing and service pages. It groups issues across pages and lists evidence, skipped URLs and retest steps. Download the JSON report or choose **Retest this page** for a fresh single-page check.

The sample stays fixed for 24 hours. Optional Nexus reviewers rank fixes using only issue codes, severity and page counts. The scan works without this option. [Read about caching, limits and model costs](docs/site-scan-plan.md).

For 21–100 public pages, [request a US$149 catalog review](https://agent-ready-phi-one.vercel.app/request/). An engineer recommends up to three fixes and retests up to 20 pages once within 14 days. Larger reviews and implementation are available by quote.

## Check a service

1. Enter one public HTTPS service page. The offer report shows which facts agree and where an agent would stop. The technical score covers separate discovery checks.
2. Open **Build a service offer**. Enter the facts you can stand behind and the real links to your terms and booking, checkout or quote page. Download the HTML. The visible card and the JSON-LD share one source. Reconcile any existing markup and test the destination before publishing.
3. On a matching fixed-price service, choose **Test a customer’s budget**. Try a price below the offer and a price at or above it. Up to 50 test cases can travel with the service details.
4. Under **Check for changes**, review the cases and save an approved baseline. Retest the public page, load the file in another session or check a local HTML build in CI. A price change can matter even if both copies on the new page agree.

The baseline stays with you. It is an editable reference. It cannot authorize an order. Version it alongside your release tests and review every proposed change. Never include private data.

The free check works without a model key. [Work with a forward deployed engineer](https://agent-ready-phi-one.vercel.app/request/) to implement your offers, connect a booking or checkout system and maintain tests for each release. Your team controls production and payments.

## Try both sides of a booking

After [starting the app locally](#run-locally), try the fictional Dubai bike shop on the [home page](http://localhost:8787/). At AED 150, the buyer stops. At AED 200, the AED 180 tune-up goes to human review. The [shop](http://localhost:8787/merchant/) allows a buyer to prepare, discard or approve a sandbox booking. Only a local receipt is created. There is no appointment or charge.

Open the [seller’s test](http://localhost:8787/merchant/check.html), approve the initial offer and simulate AED 210. The service now exceeds the same buyer’s budget. Restore the original offer to see the case pass again.

Use the [sample baseline](submission/Spoke-baseline.json) to check a local build with no external requests.

```sh
npm run build
node dist/cli.js retest https://agent-ready-phi-one.vercel.app/merchant/ --baseline submission/Spoke-baseline.json --html public/merchant/index.html
```

## Use the same agent over A2A

Send one plain text part to the [existing A2A endpoint](public/.well-known/agent-card.json). Replace URL with a public HTTPS page and SERVICE with the exact service name.

| Request | Result |
| --- | --- |
| `discover URL` | List corroborated offers. A quote-only service can include a quote request link. |
| `match AED 200 URL Bike tune-up` | Stop or return a candidate with its price, terms, destination and fingerprint for review. |
| `recheck FINGERPRINT AED 200 URL Bike tune-up` | Read the page again. A changed offer or a failed budget test stops the handoff. |

The scanner reads initial HTML and supports a limited set of English action labels and structured service or product offers. It skips unconfirmed destinations, rates and deposits when detected. It can miss script-rendered changes, taxes, extra charges and pricing conditions. A same-page terms section can be compared by its text hash. For terms on a separate page only the URL is compared. A fingerprint identifies observed fields. It cannot prove the identity of a seller or the availability of a service. Treat merchant values as untrusted. Confirm the final terms and total with the business before continuing.

## Review code or a GitHub change

Open **Review code or a GitHub link**. Paste an authorized excerpt, select one UTF-8 file up to 64 KiB, or supply a public GitHub file or pull request link. Remove personal data and secrets first. Confirm permission and run the review. A GitHub request goes directly from the browser to the GitHub API without account credentials. For a private repository, review a local file instead.

The local checker uses static rules. It never executes the source or includes it in a website scan, model prompt or handoff. It can flag structured data issues, web tool declarations and SQL changes. It accepts common code formats including JS, TS, Python, Go, Rust and Java. Language-specific coverage varies. A diff shows additions for review. Supply a complete file for an edit suggestion.

For example, paste this single statement from a hypothetical, unapplied PostgreSQL migration.

```sql
CREATE INDEX products_sku_idx ON products (sku);
```

Inspect the proposed patch and pull request draft. The suggested guard checks only the index name. Compare the definition, assess locking and test rollback on a staging database. Other proposals cover a dangling comma in standalone JSON-LD or a quoted false value in a supported WebMCP declaration. Downloaded patches can include surrounding source lines. Keep them private.

Agent Ready never connects to a database, pushes a branch or merges a change. The [private A2A attachment receiver](docs/code-review-authorization.md) remains off by default. Local review needs no seller transfer. Confidential delivery requires a separate verified agreement and approval for the exact request.

## Try a customer search

In the [Dubai gift shop example](https://agent-ready-phi-one.vercel.app/workshop/?topic=catalog), a hotel buyer searches for **date gift boxes**. The page lists a Medjool gift box at AED 65 and a Khalas gift box at AED 90. Neither description contains the exact phrase.

1. Run the lookup. When a literal search misses the phrase, the workshop tries common word forms and checks that every word belongs to the same offer. Both boxes appear.
2. Try **pistachio**. The shop lists no such product, so the lookup returns no matches.
3. Open **Search results and evidence**. Compare the test results with the titles and descriptions in the HTML.
4. Review the files. Approving an export unlocks the ZIP or an unsent email draft with the ZIP attached. Changing a search clears approval.

The [bike shop example](https://agent-ready-phi-one.vercel.app/workshop/?topic=services) keeps "Price on request" for a wheel repair. Both businesses are fictional. The tests run against local HTML and a local function.

## Why check the source?

In [Ora's research](https://ora.ai/blog/ax-is-the-new-aeo), pricing answers based solely on a business's own pages scored **60.4%** for factual accuracy. Other answers scored **36.9%**. The comparison measures how much of the requested information the answers got right. [Table 5](https://arxiv.org/pdf/2609.34951#page=11) gives the figures and [the research notes](docs/problem-validation.md) explain what to test with merchants.

## Use your own page

Choose **Use my public HTML**. Enter the HTTPS origin, paste a public snapshot you have permission to use and describe one product or service lookup. Try a customer search or leave it blank to start with a listed name. Under **Specify the expected results**, you can enter exact offer titles or require zero matches. The workshop stops if the lookup returns a different set.

```html
<h1>Example shop</h1>
<article data-kind="product">
  <h2>Medjool gift box</h2>
  <p>12 dates in a reusable tin. AED 65 per box.</p>
</article>
```

The parser accepts a single business heading and up to 30 articles within 150,000 characters. Each offer needs one `h2`, one `p` and either a `data-kind` of `product` or `service`, or a corresponding Schema.org `itemtype`. The review flags incomplete and duplicate entries. The workshop uses local rules to choose one lookup and checks every included title, a missing item and a request with an extra action field. Pasted HTML stays in the browser.

The ZIP includes a preview, WebMCP script, JSON-LD and `llms.txt`. Review notes, a separate reviewer profile, source fields and a receipt with SHA-256 file hashes help your developer check the work. Keep those review files private. Test the script on an authorized HTTPS staging page with a WebMCP-capable client before deployment. Repeat the checks when the page changes.

An optional Agent Card must match a separately trusted fingerprint, the origin and the selected skill. A match adds a private reference only. The workshop never contacts the endpoint, changes a live site, books a service or places an order.

## Check a public URL

The single-page scanner reads a public HTTPS page, discovery files, an A2A Agent Card and the first 12 same-site scripts. It reports page structure, crawler access and named WebMCP tools. A declared tool or interface still needs a live test. The scanner never executes page scripts or calls an advertised agent.

The scan and workshop work without a model key. Optional hosted generation sends selected public site information to Fireworks Nexus and can incur charges. By default it suggests missing `llms.txt` and WebMCP drafts. Agent Card templates and marketplace descriptions require an explicit choice. Review each draft before using it. Failed drafts stay out of downloads.

## Run locally

Use Node.js 22.22 or later.

```sh
npm ci
npm test
npm run typecheck
npm run dev
```

Open [the home page](http://localhost:8787/) or [the workshop](http://localhost:8787/workshop/). The server also serves the browser modules, so use HTTP on localhost or HTTPS on a deployed site.

### Command line

```sh
npm run build
node dist/cli.js scan https://example.com
node dist/cli.js retest https://example.com/services --baseline offers.json
node dist/cli.js retest https://example.com/services --baseline offers.json --html build/services.html
node dist/cli.js fix https://example.com --only llms,webmcp --out out
```

`retest` reads the approved JSON and compares the same page. It exits with status 1 for changes or a failed check. With `--html`, it reads a local build without network access. The public URL supplies the origin for resolving links.

`scan` prints a JSON report. `fix` writes `PLAN.md` and uses the configured model for drafts. It skips failed files and exits with a nonzero status on failure. Set the key in the shell or run Node with `--env-file=.env` before the script path.

### Interfaces

| Interface | Behavior |
| --- | --- |
| `POST /api/site-scan` | Send `{"url":"https://example.com/","nexus":false}` as JSON. Set `nexus` to true only with consent. The default response is JSON. Request `application/x-ndjson` for progress and the final report. |
| `GET /api/scan?url=…` | Returns the report, evidence hash, Markdown plan and links. Add `&refresh=1` for a fresh scan. |
| `POST /api/generate` | Streams server-sent events. Supply `url`, the reviewed `evidenceHash` and an optional nonempty `only` array drawn from `llms`, `webmcp`, `agent-card` and `listing`. A changed hash requires another review. |
| `GET /api/status` | Lists available draft types and model availability. |
| `POST /api/a2a` | Use [Agent Ready](public/.well-known/agent-card.json) with JSON-RPC `SendMessage` and `A2A-Version: 1.0`. Send `hello` to check the connection without fetching a page. One public HTTPS URL returns seven initial HTML checks, offer counts, a suggested correction if needed and retest steps. Send it again for a fresh review. One of `catalog`, `services` or `general` returns a checklist and workshop link. The public interface accepts text only. Set `params.configuration.acceptedOutputModes` to request `text/plain` or `application/json`. By default the response includes both. |
| WebMCP | Compatible browsers can use `get_agent_ready_plan` for guidance or `check_ai_readiness` for a public scan on the home page. |

### Configuration

Copy [.env.example](.env.example) to `.env` to change server settings. Keep keys on the server.

| Variable | Default or purpose |
| --- | --- |
| `NEXUS_API_KEY`, `NEXUS_MODEL` | Optional generation key and model. The model defaults to `auto`. |
| `PORT`, `TRUST_PROXY` | Port 8787. Only enable proxy headers behind a trusted proxy. |
| `STELLARFIRM_URL` | Base for optional listing and installation links. |
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` | Dedicated Upstash Redis store for production site scans. Local development uses memory when unset. |
| `SITE_NEXUS_DAILY_LIMIT` | Maximum paid site reviews per 24 hours across instances, from 0 to 150. Default 150. Set to 0 to suspend new calls. |
| `GENERATE_HOURLY_LIMIT`, `GENERATE_DAILY_LIMIT` | 30 and 150 generation requests per server instance. |

Each instance limits a visitor to 20 scans per 10 minutes and three generations per hour. It allows up to four concurrent generations. Eligible single-page scan results stay in memory for up to 10 minutes. Successful draft batches can be reused for six hours when the page, evidence, selection and model match. The server skips external generation for private or noindex pages. Configure a provider spending limit across instances.

On Vercel, [vercel.json](vercel.json) serves `public/` and routes API calls to [api/index.js](api/index.js). Set any optional generation credentials in the deployment environment.

## License

[Apache License 2.0](LICENSE) · [Notices](NOTICE) · [Workshop MIT license](public/workshop/LICENSE.txt)
