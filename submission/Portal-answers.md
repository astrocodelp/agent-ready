# Agent Ready

**Short description**

Agent Ready helps companies make their services easier for AI agents to discover and buy on a customer’s behalf. A free check compares what a business publishes about a service with what a buyer can see and where they can book, request a quote or check out. Our proposed engineering service implements these paths and checks them again when offers change.

**Applicant checklist**

These answers follow the [submission guide](https://create-ai-agents-competition.in.howspace.com/submit), pages 33–34. Keep this checklist out of the portal.

- Add verified merchant observations to Canvas sections 1, 2 and 6 and the validation slide. Include dates, sample size, the manual baseline, feedback, changes and any actual commitments. Obtain consent for quotations.
- Confirm the participant details, declarations and field limits. Verify the public release and all judge links from a signed-out browser.
- Provide the final accessible pitch video link. The pitch must play the same demo embedded in the presentation. Keep the participant visible and explain the demonstration aloud.

## AI Agent Business Canvas

### 1. Problem

1. A buyer asks an assistant to find a Dubai bike tune-up under AED 200. If the service page says AED 180 but its structured data has a stale price or the link opens the wrong repair, the buyer has to start again.
2. Service companies and agencies face this risk each time they change an offer, its terms or a booking system. The frequency needs field measurement.
3. Staff compare published details, check the destination, correct the source and rerun the test. We will measure minutes per release, errors and lost handoffs. Lost sales remain unquantified.
4. [Ora’s pricing study](https://arxiv.org/pdf/2609.34951#page=11) found answers using only a business’s own pages scored 60.4% on requested facts, compared with 36.9% for other answers. The study motivates a source check. It leaves the impact of Agent Ready on bookings open.

### 2. Market opportunity

1. [DMCC reported over 290 e-commerce firms in its Dubai district in February 2023](https://dmcc.ae/latest-news/dmcc-e-commerce-ecosystem-boost-mena-regions-usd-32-billion-e-commerce-sector). We use 290 as a historical local reference. The number selling suitable services and the current UAE market size remain unknown.
2. Customer validation is pending. We will count requests for quotes, accepted pilots, payments and renewals separately.
3. At AED 144,000 per year, the reference group would represent AED 41.76 million if all bought. This is a local TAM illustration. Assuming 20% qualify gives a SAM of 58 firms or AED 8.352 million. Six clients would fill two engineers’ capacity, an illustrative SOM ceiling of AED 864,000 annualized.
4. Start with UAE companies that regularly update several bookable services. Agencies that maintain those sites are potential partners or buyers. Count each signed engagement once.

### 3. Solution

1. Check the public offer, identify conflicting facts and test whether a buyer with a specific budget can reach the correct route. An owner-approved baseline lets the team repeat the check after a release.
2. The agent compares the requested service, price, currency and terms link against the source. It can stop for ambiguity, ask for a quote or prepare a matching offer for human review.
3. A public URL triggers the check. A buyer supplies the service and budget. The business can export service HTML with structured data and give a developer the instructions to implement and test the route.
4. In the fictional Spoke Dubai sandbox, a bike tune-up costs AED 180. After the buyer checks the scope and terms, approval produces a local receipt showing AED 0 charged. It creates no real booking.

### 4. Current solutions

1. Teams manually inspect a service page and ask a developer to verify its structured data, pricing and destination.
2. They may also use search tools, assistant evaluations and a spreadsheet of checks after each release.
3. A page may still list the correct service while a machine-readable price or booking link points elsewhere. Separate checks make the change harder to trace.
4. We would compare the manual workflow with a repeatable, merchant-approved test. The buying case depends on fewer missed regressions and fewer review minutes at equal or better accuracy.

### 5. Target audience

1. Buyers benefit when an assistant finds the right service within budget. The merchant can verify the route and the developer gets a reproducible test.
2. A commerce manager or agency lead runs the free check. A commerce director or agency owner approves spending. The client’s developer controls release.
3. Start with companies offering repairs, appointments and other services with public terms. Quote-only services need a clear route to request a price.
4. Reach operators through direct outreach and agency introductions. Ask each for a permitted page and a real buyer question.

### 6. Ideal customer persona

1. A Dubai service operator manages offers across several locations and coordinates price changes with a web team.
2. The operator needs agents to find the exact service, stay within budget and send buyers to the correct booking or quote page.
3. We expect teams to repeat checks after changes to services, prices or booking providers. Measure actual frequency during the pilot.
4. Spoke Dubai and the gift shop are fictional demonstrations. We have no verified user results, sales or realized savings to report.

### 7. Key differentiators

1. The team can follow one buyer request from the visible offer through the structured price to the exact next step and preserve that case for the next release.
2. Each client owns a regression library of approved offers, buyer constraints, expected stops, prior failures and fixes. The engineering service would maintain that history with the client.
3. A fresh comparison flags changes to the seller, offer, price, scope, terms link or destination. The developer can isolate the change before approving a replacement baseline.
4. Test five merchants with ten questions each on ordinary and corrected staging pages. Score 100 attempts for correct facts, appropriate stops and correct routes. Separately introduce 15 known changes and record detections, false alarms, installation effort and reviewer minutes.

### 8. Competitors

1. Alternatives include an internal developer, [Ora](https://ora.ai/docs) and an embedded engineering provider such as [UltraDeployment](https://ultradeployment.com/uae).
2. Internal developers know their booking system. Ora tests live agent journeys. UltraDeployment offers broader AI implementation. We focus on verifying a merchant’s offer and preserving its acceptance tests across releases.
3. The free check covers one page or a daily sample of up to 20 public pages on one site. Compare developer time, coverage and cost on the same merchant sites before claiming savings.
4. Each reviewed release adds client-specific test cases. The advantage we aim to build is faster diagnosis and fewer recurring errors. We have no exclusive dataset or measured competitive advantage yet.

### 9. Go-to-market plan

1. Show a missed service, stale price or wrong buying link in a free check. Prioritize the landing page and product or service pages. For wider coverage, invite the owner to [request a quote](https://agent-ready-phi-one.vercel.app/request/) or hire an engineer to implement changes.
2. Budget AED 3,000 monthly for outreach and agency introductions. Seek publisher verification for the existing external Agent Ready service on [StellarFirm](https://stellarfirm.ai/marketplace).
3. From the first paid month, target three clients by month three. Add a second engineer in month six if a fourth client commits and cash allows. Seven wins and one exit give six clients at year end.
4. Track quote requests and paid reviews per 1,000 free searches, time to an accepted release, engineering contracts and renewals. Track marketplace orders separately after launch.

### 10. Commercial model

1. **Forward Deployed Engineer as a Service** would cost AED 12,000 per month for 40 hours of implementation and testing. A separate one-time US$149 review covers 21–100 total pages on one domain, up to three recommended fixes and one retest of up to 20 pages within 14 days. Larger reviews require a custom quote. A proposed US$29 StellarFirm order covers one correction draft and a same-page retest.
2. Assume 20 accepted kits per client-month. One kit covers an offer, its route and evidence for a release. Include failed attempts and retests in the same kit. Direct cost is AED 425 at full utilization and AED 481 in the first-year scenario.
3. Three clients bring AED 36,000 monthly against AED 25,500 direct costs. Gross margin is 29.2%. After AED 6,000 overhead, AED 4,500 remains. Two clients lose AED 7,000 a month. Year one models AED 600,000 in fees and AED 47,000 operating surplus.
4. The forecast needs at least AED 25,500 to cover its largest cumulative operating loss before collection delays and launch costs. Secure funding before hiring. The forecast excludes sales of catalog reviews and marketplace orders.

### 11. Operational and agent model

1. Rules parse public HTML and JSON-LD, compare offers with visible evidence and match a service to a budget. A separate optional drafting path uses Fireworks Nexus. The buyer sandbox and local workshop need no paid model.
2. The merchant approves the facts and baseline. The buyer reviews the proposed booking and can discard it. Only explicit approval creates a local sandbox receipt. The developer controls deployment.
3. The hosted check takes public HTTPS pages. Baseline files stay with the owner. Never include credentials or personal details. Live private file delivery is disabled.
4. In a local test on the fictional shop, the AED 180 tune-up passed for review at AED 200 and stopped at AED 150. A simulated update to AED 210 in both HTML and JSON-LD triggered a baseline warning and stopped the buyer. All 12 scripted decisions and 8 baseline comparisons matched expectations. In a separate lookup benchmark, six of nine checks passed with literal search and nine passed after one retry per page.

### 12. Key partners and scale

1. Merchants provide verified service details. Developers supply staging access and test the destination. Agencies can introduce buyers. No partnership is assumed.
2. Unsupported page structures, changed prices, stale terms, unavailable booking systems and approval delays can block delivery.
3. One engineer has 120 delivery hours for three clients each month. Reusing the client’s tests helps prioritize what needs review. Add capacity only against funded demand.
4. Vasileios Drosatos leads product and engineering. Next, validate real service pages, measure time to an accepted change and confirm that another engineer can reproduce each test before expanding.

## AI Agent Card

### 1. Defined task

Determine whether a buyer can identify the right company and service, verify the published offer and reach a booking, quote or checkout step. Prepare a matching offer for human review or explain why to stop.

### 2. Trigger

The merchant submits one permitted public HTTPS URL and can choose a single-page check or a website sample of up to 20 pages. A buyer can add a service name, budget and currency. In the fictional shop, selecting a repair starts a separate local booking preview.

### 3. Workflow

1. Read the initial HTML. Look for an identifiable business and supported structured offers.
2. Compare the public service name, scope, price and currency with the visible offer. Check for matching terms and action links.
3. For an explicit buyer request, require one matching service and currency. Stop for uncertainty, missing facts, quote-only pricing or a price above the limit.
4. Return the offer and destination for human review. The scanner never follows the booking link or submits payment.
5. The merchant can generate service HTML and JSON-LD locally, then ask a developer to integrate the approved route. Save a baseline only after reviewing the facts.
6. Rerun a fresh check for the same page after a release. Investigate changes before accepting a new baseline.
7. In the sandbox only, a person can approve the prepared booking or discard it. Approval creates a local receipt with no charge.

### 4. Tools and integrations

The scanner parses HTML and structured data. The existing Agent-to-Agent (A2A) endpoint supports discovery, budget checks and a fresh check against an offer fingerprint. Send a public URL or a budget request such as `match AED 200 https://agent-ready-phi-one.vercel.app/merchant/ Bike tune-up`. The browser generates offer markup locally. Developers can run `agent-ready retest https://agent-ready-phi-one.vercel.app/merchant/ --baseline offers.json` with that page’s approved baseline. Optional hosted drafting uses Fireworks Nexus, with automatic model selection by default. The separate workshop produces a read-only WebMCP lookup.

### 5. Data sources

The public page provides the seller, service description, price or quote status, currency, terms link and destination. The buyer supplies a budget. The owner supplies a reviewed baseline for comparison. Spoke Dubai’s two repairs and the gift shop catalog are fictional.

### 6. Shape

One Agent Ready service checks offers and applies buyer constraints using rules. For site scans, optional Nexus reviewers rank catalog and buying issues. An editor selects priorities from those findings. Only verified evidence and prepared fixes can appear in the report. The parser, matcher, baseline comparison and markup generator are tools. A2A provides another entry point. The sandbox demonstrates a buyer’s approval step in the browser.

### 7. Human approval points

- The owner confirms permission and checks service details before generating markup or saving a baseline.
- A developer verifies the real destination, tests the release and controls deployment.
- The buyer reviews the seller, service, price and scope. They can discard the preview. Only explicit approval creates a sandbox receipt.
- An owner approves each separate workshop export. Changing the search clears approval.

### 8. When unsure or it fails

A missing or ambiguous service, conflicting price, currency mismatch or insufficient budget stops the match. A quote-only offer needs a firm price before a budget decision. Changed details require fresh review. The buyer can cancel the preview. A mismatch in the separate workshop blocks export.

### 9. Data handling

The scanner sends a public URL to the server. The shared site cache retains the page selection for 24 hours and eligible reports for up to ten minutes. With consent, Nexus receives issue codes, priorities and page counts. Rankings can be reused for six hours against matching evidence. Single-page results may remain in memory for ten minutes and successful draft batches for six hours. Optional drafting can send the URL, page metadata, links, form labels and up to 6,000 characters of public text to the provider. A retry can include the draft and validation error. Provider retention is separate.

The browser keeps baseline files, sandbox receipts and locally generated markup under the user’s control. Local code review accepts an excerpt or a file. Choosing a public GitHub link contacts GitHub. Private A2A delivery remains disabled. An offline test verifies signed authorization against synthetic release evidence. An agreement cannot guarantee recipient conduct.

### 10. Cost per task

- The local sandbox uses no paid model or external payment tool. Hosting, engineering time and optional drafting still have costs.
- The engineering scenario budgets two hours at AED 200 per hour plus AED 20 in hosting and tools and AED 5 for model use and retries per accepted kit.
- Direct cost is AED 425 per kit at full capacity. Year one averages AED 481 including idle hours, assuming 1,000 accepted kits.
- One site search has a US$0.20 application budget, including infrastructure and up to three bounded Nexus calls. At 45 minutes of labor, US$5 in payment and admin costs and US$1.20 for automation, a US$149 catalog review would contribute US$97.80 before acquisition and fixed costs. The pilot must verify these assumptions.
- Listing on StellarFirm is free. Its 20% commission would leave US$23.20 on a proposed US$29 sale. Assuming US$7 in delivery costs, US$16.20 would remain before fixed costs.

### 11. Built and planned

**Built in the prototype**

- Free scans of up to 20 pages, shared caching, optional Nexus ranking and a quote request for larger reviews.

- Public offer checks, exact service and budget matching, owner-approved baselines and fresh comparisons.
- Local service HTML and JSON-LD generation, portable budget tests and command-line retesting of local builds or a public site.
- A buyer sandbox with approval, cancellation and a local receipt. No appointment or charge occurs.
- A separate read-only catalog workshop, optional hosted drafting and local source review with downloadable patches for supported cases.
- An offline private attachment authorization exercise using synthetic data.

**Planned**

- Merchant trials on staging and measured comparisons with manual work.
- Monthly engineering engagements to integrate and maintain service journeys.
- One paid same-page correction and retest on StellarFirm. Publisher verification, approval and checkout are pending.
- Confidential transfers only after live authorization, access controls and verification infrastructure are in place.

### 12. Limitations

- A static check cannot establish availability, legal meaning of terms or successful payment.
- An unchanged link to a separate terms page can conceal changes at that destination. A human must review it.
- Budget matching needs a supported offer, one exact service and the same currency. It performs no foreign exchange.
- Drift detection requires an approved reference and a new check. The prototype does not continuously monitor a site.
- The sandbox never places a real order. The separate workshop’s nine checks cover two fictional pages and do not measure market demand.

### 13. Links

- [Free website check](https://agent-ready-phi-one.vercel.app/) · [Fictional Spoke Dubai](https://agent-ready-phi-one.vercel.app/merchant/) · [AED 180 tune-up](https://agent-ready-phi-one.vercel.app/merchant/#tune-up)
- [A2A service description](https://agent-ready-phi-one.vercel.app/.well-known/agent-card.json) · [Seller price change](https://agent-ready-phi-one.vercel.app/merchant/check.html) · [Read-only gift shop workshop](https://agent-ready-phi-one.vercel.app/workshop/?topic=catalog)
- [Judge guide](https://github.com/astrocodelp/agent-ready/blob/main/submission/Judge-guide.md) · [Pitch deck](https://github.com/astrocodelp/agent-ready/raw/main/submission/Agent-Ready.pptx) · [Screen recording](https://drive.google.com/file/d/1Ay6y8eFSLhYo2pYf5ROhEn9N2Mm2PFN1/view)
- [Buyer and release tests](https://github.com/astrocodelp/agent-ready/blob/main/submission/Commerce-results.json) · [Business plan](https://github.com/astrocodelp/agent-ready/blob/main/submission/Business-plan.md) · [Financial model](https://github.com/astrocodelp/agent-ready/raw/main/submission/Financial-model.xlsx)
