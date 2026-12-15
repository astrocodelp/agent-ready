# Agent Ready business plan

**Can a buyer’s AI assistant quote the right price for the right product?** A hotel buyer comparing two gift boxes needs to know that AED 65 buys 12 dates and AED 90 buys 24. A list of prices alone leaves the buyer to check both pages. The [gift shop workshop](https://agent-ready-phi-one.vercel.app/workshop/?topic=catalog) shows how a merchant can test that question and give a developer a read-only lookup with the source for each answer.

The shop is fictional. The [free website check](https://agent-ready-phi-one.vercel.app/#scanner) and workshop are available today. Customer validation is pending. All prices, costs, sales volumes and staffing below are proposals to test. The [editable financial model](Financial-model.xlsx) starts with the first paid engineering engagement.

## Who buys and why

Start with UAE merchants whose catalogs change frequently and web agencies that maintain them. The commerce lead owns the accuracy of product details. The technical lead controls deployment. Ask both to bring a recent customer question, the approved answer and the time it took to verify or correct it. An agency can introduce several merchants. Count each paying engagement once.

[Ora’s pricing research](https://ora.ai/blog/ax-is-the-new-aeo) found that answers drawn exclusively from the business’s own pages scored 60.4% on factual accuracy, compared with 36.9% for other answers. [Table 5](https://arxiv.org/pdf/2609.34951#page=11) reports scores for requested facts. The study leaves open whether installing a lookup helps these merchants or whether they will pay for it.

Merchants can already ask an internal developer to improve their catalog or use a tool such as [Ora](https://ora.ai/docs) to test assistant journeys. Our offer brings one customer question through implementation, independent review and a repeatable test after the next catalog change. A team with its own engineering capacity may only need the review.

## From a free check to a paid engagement

| Route | What the buyer receives | Proposed price |
| --- | --- | ---: |
| Website check | A public-page assessment and a first issue to investigate, where the check finds one | Free |
| Forward Deployed Engineer as a Service | An engineer works with the client to implement and maintain read-only lookups, test changes and support release | AED 12,000 per month for 40 hours |
| Self-service review on [StellarFirm](https://stellarfirm.ai/marketplace) | The existing Agent Ready agent reviews one public page, suggests a correction when needed and gives retest instructions | US$29 per review, subject to listing and payment verification |

Teams can also inspect one source file or a public GitHub change locally. For supported cases, the checker offers a patch and pull request draft. This includes a limited PostgreSQL migration check. Any private transfer to a seller needs separate permission, verified confidentiality terms and a secure delivery path. That private service is disabled.

An illustrative month reserves eight hours to agree on source pages and expected answers, 16 for implementation, eight for staging tests and eight for maintenance and handover. The merchant approves the facts. The developer reviews the kit and controls release. Missing products must stay missing and unknown prices must stay unknown. Keep ordering, payments and account changes outside the lookup. If the source changes, rerun the tests before approving the new version.

## How large is the first market?

[DMCC reported over 290 e-commerce companies in its Dubai district in February 2023](https://dmcc.ae/latest-news/dmcc-e-commerce-ecosystem-boost-mena-regions-usd-32-billion-e-commerce-sector). We use 290 as a historical starting group. The number of current UAE buyers remains unknown. Each year of service would cost one buyer AED 144,000.

| Scope | Basis | Illustrative annual fees |
| --- | --- | ---: |
| Local reference group | All 290 firms buy a full year | AED 41,760,000 |
| Serviceable group | Assume 20% have site control, recurring changes and the budget for 40 hours a month, giving 58 firms | AED 8,352,000 |
| Year-end delivery capacity | Two engineers each support three retained clients for a full year | AED 864,000 |

Build a current list with merchant and agency introductions. Verify each qualification criterion before replacing the 20% assumption. Six clients would fill all available engineering hours. The annualized figure assumes those clients continue for another 12 months.

## First sales and product milestones

| When | Action and decision |
| --- | --- |
| Before paid delivery | Recruit five UAE merchants. Agree on ten questions per site in advance. Run each question on ordinary and lookup-enabled staging pages, giving 100 trials. Have owners grade answers without seeing which version produced them. Use the [pilot procedure](../docs/problem-validation.md). |
| First offer | Show the owner inaccurate answers, unsupported claims and safe refusals. Compare manual effort with time to an accepted kit. Ask for a paid engagement at the proposed price. Record quotes, acceptances, completed installations and payments separately. |
| Paid months 1–3 | Target three active clients. Spend AED 3,000 a month on outreach and agency introductions. Track qualified conversations per free check, paid wins, review minutes and repeat work. If clients need only a single fix, test the one-page offer. |
| Months 4–6 | Repeat saved questions after catalog changes. Measure renewals and time spent on maintenance. Add the second engineer in month six only if a fourth client commits and the business can fund the ramp. |
| Months 7–12 | Target six active clients by year end. Extend page formats and language coverage only where merchant examples and approved tests support them. Verify marketplace terms and test the purchase flow before forecasting self-service income. |

## What one accepted task costs

Count one kit when a developer accepts a reviewed lookup for an agreed page and task. Record failed attempts and retries against the same task. Divide total delivery spend by accepted kits. The local workshop makes no paid model calls.

At 120 delivery hours and AED 24,000 in monthly employment costs, one engineer costs AED 200 per available hour. A full schedule serves three clients. At an assumed 20 accepted kits per client per month, the average kit takes two hours including review and maintenance.

| Direct cost per accepted kit at full capacity | AED |
| --- | ---: |
| Engineering time including review | 400 |
| Tools and hosting, AED 400 per client divided by 20 | 20 |
| Allowance for paid model calls including retries | 5 |
| **Total** | **425** |

One client contributes AED 11,500 after variable costs. Three clients bring AED 36,000 in monthly fees against AED 25,500 in direct costs, leaving AED 10,500 gross profit and a 29.2% gross margin. Outreach costs AED 3,000 and administration and the free checker share another AED 3,000 monthly. That leaves **AED 4,500 per month**. A single engineer needs three clients to break even at the proposed fee. Two clients would leave a monthly loss of AED 7,000.

## First 12 paid months

The forecast assumes seven wins and one departure, with each active month billed in full. It pays for idle capacity. The first engineer works 12 months and the second works seven. Together they use 2,000 of 2,280 available hours.

| Service forecast | Year 1 |
| --- | ---: |
| Fees from 50 client-months | AED 600,000 |
| Employment costs for 19 engineer-months | AED 456,000 |
| Hosting and tools | AED 20,000 |
| Paid model calls and retries | AED 5,000 |
| **Gross profit** | **AED 119,000 (19.8%)** |
| Outreach and other operating expenses | AED 72,000 |
| **Operating result before tax, financing and launch costs** | **AED 47,000 (7.8%)** |

The full year averages AED 481 per accepted kit including unused hours, assuming 1,000 kits. Outreach spend of AED 36,000 works out to about AED 5,143 per new client before founder sales time. Neither estimate has been measured in a pilot.

The largest cumulative operating loss is AED 25,500 in month two. Cumulative results turn positive in month nine. Confirm collection dates, launch costs and hiring terms before sizing the cash reserve. A 10% fee reduction with the same staffing and sales turns the year into an AED 13,000 loss. A 10% increase yields AED 107,000. In the workbook, change the highlighted **Assumptions** cells to test pricing, hiring, wins and departures. **Forecast** caps billed work at available capacity and flags unserved requests.

### Separate marketplace scenario

The forecast assumes **zero paid reviews**. A US$29 review would contribute US$16.20 if the seller kept 80% of the price and delivery cost US$7 including support. The share and costs are illustrative. Verify fees, refunds, model usage and support time before pricing a live order. The **Economics** sheet keeps these proceeds in US dollars and excludes them from engineering revenue. If an engineer handles support, subtract those hours from available client capacity before taking more orders.
