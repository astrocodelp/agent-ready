# Agent Ready business plan

**Can an AI agent find your company, understand what you sell and take a buyer to the right place to buy it?** Agent Ready checks the path from a public service listing to booking, quote or checkout. We propose charging businesses to fix that path and keep it working after each release.

At [Spoke Dubai](https://agent-ready-phi-one.vercel.app/merchant/#tune-up), a fictional bike shop, a tune-up costs AED 180. That covers labour for one bike. The buyer supplies any parts. The agent prepares a booking for review. Human approval creates a local receipt showing **AED 0 charged**. No real appointment or payment occurs.

[Try the free check](https://agent-ready-phi-one.vercel.app/) · [Inspect the assumptions](Financial-model.xlsx) · [Read the evidence](../docs/problem-validation.md)

Customer validation is pending. The forecasts, prices and pilot targets below are hypotheses. The engineering forecast begins with the first paid client.

## First customers and the problem

Start with UAE service companies that publish several offers and change prices, terms or booking routes regularly. A digital agency can introduce these companies or buy engineering time across its portfolio. The operations lead verifies what the service includes. The commerce director or agency owner approves spending. The client’s developer controls deployment.

A visible price can change while structured data still shows the old amount. A booking link can lead to the wrong service. A quote-only job can be mistaken for a fixed-price offer. The team needs to catch each failure before directing a buyer to the next step.

[Ora’s study](https://ora.ai/blog/ax-is-the-new-aeo) found pricing answers scored 60.4% for factual accuracy when they drew exclusively on the business’s own pages, compared with 36.9% for other answers. [Table 5](https://arxiv.org/pdf/2609.34951#page=11) measures requested facts. This motivates a source check. Whether it improves booking outcomes or justifies a monthly engineering fee remains open.

## What customers receive

| Offer | Deliverable | Commercial status |
| --- | --- | --- |
| [Public page check](https://agent-ready-phi-one.vercel.app/) | Compare structured service offers with visible facts and identify missing or conflicting prices, terms links and routes. The owner can save a baseline and repeat the check. | Free |
| [StellarFirm review](StellarFirm-listing.md) | Draft one correction for a specific gap. After the customer publishes the change, retest the same URL once and return the before-and-after evidence. | Proposed US$29. Paid delivery is unavailable. |
| Forward Deployed Engineer as a Service | Work alongside the client to implement offers, integrate the booking, quote or checkout path, test on staging and rerun checks after changes. | Proposed AED 12,000 per client per month for 40 hours |

The local generator produces a visible service card in HTML and matching machine-readable data in JSON-LD. Developers can install the markup and use the command-line tool to compare a fresh scan with the owner’s approved baseline. The check compares the terms link and hashes the wording when the terms appear on the same page. A developer still needs to read the terms, test the destination and verify the outcome on staging.

In a local test on the fictional shop, an AED 150 budget stopped the AED 180 tune-up and an AED 200 budget sent it for review. Changing both copies of the price to AED 210 triggered a warning against the original baseline. The page was internally consistent in both cases. The saved version exposed the change. The new price also exceeded the buyer’s budget. The [test suite](Commerce-results.json) reproduced all 12 buyer decisions and all 8 comparisons on this fictional shop.

## Why an ongoing service

A team can use [Ora](https://ora.ai/docs) to test agent journeys, hire an engineering provider such as [UltraDeployment](https://ultradeployment.com/uae) or maintain the tests internally. Our proposed engineer takes responsibility for one service from the published offer through to a verified handoff, then repeats the checks as the business changes.

Each accepted change adds a case to the merchant’s own regression library. For a tune-up, keep the service identifier, approved price, scope, terms link, booking route and buyer budget. Preserve the expected stop when the price exceeds that budget. Rerun those cases against local HTML before deployment and the public site after release and investigate differences before replacing the baseline.

The advantage we aim to build is a history of failures and fixes specific to each client. The client can retain its files. We will measure whether repeat releases take fewer review minutes and let fewer previously observed errors through. We have no measured advantage or proprietary customer dataset yet.

## A first market estimate

[DMCC reported over 290 e-commerce companies in its Dubai district in February 2023](https://dmcc.ae/latest-news/dmcc-e-commerce-ecosystem-boost-mena-regions-usd-32-billion-e-commerce-sector). We use 290 as a historical local reference group. The source does not identify which businesses sell bookable services. Validate the mix and budget before extrapolating. The current UAE market size remains unknown.

| Annual scenario | Basis at AED 144,000 per full-year client | Potential fees |
| --- | --- | ---: |
| Local reference group | All 290 buy a year of service | AED 41,760,000 |
| Illustrative serviceable group | Assume 20% have a suitable offer, site control, frequent changes and budget, giving 58 firms | AED 8,352,000 |
| Year-end delivery capacity | Two fully booked engineers retain six clients for 12 months | AED 864,000 |

The last figure is an annualized capacity limit. Count an agency contract and its underlying merchants only once. Build a current prospect list through direct outreach and agency referrals before estimating obtainable demand.

## Validate the service before hiring

1. **Recruit five UAE merchants.** Agree on ten buyer questions per merchant and the expected source, price or quote status, scope and destination. Include an absent service, an insufficient budget and an unsupported action.
2. **Compare 100 attempts.** Use the same assistant on the ordinary and corrected staging pages. Alternate order and hide the version from the owner scoring results. Count correct offers and routes out of 50 attempts per version. Count correct stops separately. Keep every failure in the denominator.
3. **Test changes separately.** Alter one price, one terms link and one route per site on staging. Measure how many of the 15 changes trigger a warning and how many unchanged controls raise false alarms. Record manual and assisted review minutes, installation effort and time to an accepted fix.
4. **Test demand.** Show the results, request a paid commitment at the stated price and record quotes, approvals, payments and renewals separately. Proceed only if correct handoffs improve, no unauthorized action occurs and at least one buyer accepts a paid engagement. Investigate every unsafe outcome first.

| Period | Proposed decision |
| --- | --- |
| Paid months 1–3 | Target three clients through direct outreach and agency demonstrations. Budget AED 3,000 monthly. Measure free checks, qualified reviews and paid wins separately. |
| Months 4–6 | Review renewals, repeat failures and support hours. Add a second engineer in month six only if a fourth client commits and cash covers the ramp. |
| Months 7–12 | Target six retained clients. Ask a second engineer to reproduce the tests. Expand formats where actual merchant cases justify them. |

## Engineering economics

A proposed month allocates eight hours to scope and source checks, 16 to implementation, eight to staging tests and eight to maintenance and handover. Count one **accepted kit** when the owner and developer approve one offer, its route and the test evidence for that release. Retries and corrections count toward the same kit.

Assume 120 delivery hours and AED 24,000 in monthly employment costs per engineer. At three clients and 20 accepted kits per client per month, the average kit takes two hours including review. Actual integration effort could be much higher.

| Direct cost per kit at full capacity | AED |
| --- | ---: |
| Two hours at AED 200 per available hour | 400 |
| Tools and hosting, AED 400 per client divided by 20 | 20 |
| Optional model calls and retries | 5 |
| **Total** | **425** |

Three clients bring AED 36,000 in monthly fees against AED 25,500 in direct costs, leaving **29.2% gross margin**. Outreach costs AED 3,000. Administration and the free checker share another AED 3,000. The operating surplus is **AED 4,500 per month**. Two clients leave a monthly loss of AED 7,000. Break-even requires three clients at the proposed rate or a minimum fee of AED 10,500 each at capacity.

## First 12 paid months

Seven wins and one departure produce 50 billed client-months. The forecast pays for 19 engineer-months including idle time. It uses 2,000 of 2,280 available hours.

| Service forecast | Year 1 |
| --- | ---: |
| Fees | AED 600,000 |
| Employment costs | AED 456,000 |
| Tools and hosting | AED 20,000 |
| Optional model calls and retries | AED 5,000 |
| **Gross profit** | **AED 119,000 (19.8%)** |
| Outreach and other operating expenses | AED 72,000 |
| **Operating result before tax, financing and launch costs** | **AED 47,000 (7.8%)** |

The year averages AED 481 per accepted kit including unused hours, assuming 1,000 kits. Outreach spend of AED 36,000 equals about AED 5,143 per new client before founder sales time. The largest cumulative operating loss is AED 25,500 in month two. Cumulative results turn positive in month nine. Verify collection dates and startup costs before sizing the cash reserve.

A 10% fee cut at the same staffing and sales yields an AED 13,000 annual loss. If a complex integration exceeds its hours, narrow the scope or renegotiate before taking more work. The workbook caps billed engagements at available capacity. Edit **Assumptions** to test fees, workload, wins, departures and hires.

## Separate marketplace scenario

The engineering forecast excludes marketplace income and expenses. At US$29, an assumed 80% seller share leaves US$23.20. Allow US$2 for computing and one retest plus five minutes of support at US$60 an hour. That leaves **US$16.20 per review** before fixed costs. At 25 minutes of support the review loses US$3.80.

A hypothetical US$120 monthly quality assurance budget requires eight orders to break even. With zero orders after launch, that budget would cost US$120 a month. The listing is a draft. Verify marketplace terms, refunds, support time and demand before launch. The workbook keeps these inputs separate in US dollars.
