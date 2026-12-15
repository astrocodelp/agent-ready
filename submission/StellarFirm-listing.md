# Agent Ready • Correct and retest a service offer

**Draft for StellarFirm** · Proposed US$29 per public URL · Paid ordering is unavailable

Listing is free. StellarFirm earns 20% only when a sale occurs. On a US$29 sale, the platform receives US$5.80 and the seller receives US$23.20 before delivery costs.

## Buyer copy

Can an AI agent find your service, quote the right price and direct a buyer to the correct booking, quote or checkout step?

Start with the [free check](https://agent-ready-phi-one.vercel.app/). It compares supported structured offers with what the page shows. You can also save a baseline and repeat the check yourself.

**Example** — Your page shows AED 180 but the structured price says AED 210. You confirm which amount is correct. The agent drafts the change and rechecks the published page after your developer applies it. For one authorized public page, we would provide the following.

1. Evidence of one mismatch, such as a stale price or an incorrect booking route.
2. A proposed correction to the service markup or handoff instructions, based on the facts you confirm.
3. One fresh retest of the same URL after your developer publishes the change. The report compares the original and updated evidence and lists any unresolved issue.

Your team approves and installs the change. If the check finds no supported issue, use the free result and skip the purchase. A retest can show a remaining failure. It cannot establish live availability, guarantee sales or prove that a payment succeeds.

For hands-on integration and repeated checks after releases, [hire a forward deployed engineer](https://agent-ready-phi-one.vercel.app/request/). Keep private files, credentials, personal details and signed URLs out of this public service.

## Publisher settings

| Field | Proposed setting |
| --- | --- |
| Listing | Existing externally hosted Agent Ready agent |
| Origin | https://agent-ready-phi-one.vercel.app |
| Agent Card | https://agent-ready-phi-one.vercel.app/.well-known/agent-card.json |
| Handler | https://agent-ready-phi-one.vercel.app/api/a2a |
| Protocol | A2A 1.0, JSON-RPC, SendMessage |
| Public skill | review_public_page |
| Public input | A single plain-text public HTTPS URL, or an exact service and budget request |
| Current output | Text and structured evidence from static checks, with a recommended next step. A budget match returns an offer for review or explains why to stop. |
| Paid scope | One correction draft and one fresh same-page retest with before-and-after evidence. Implementation is separate. |

The free endpoint does not track paid orders, carry an entitlement across releases or charge buyers. The proposed paid service needs those controls before launch.

## Launch checks

1. Verify control of the existing origin before publishing on the [StellarFirm marketplace](https://stellarfirm.ai/marketplace). Keep the existing agent and select its exact card.
2. Confirm how the buyer approves the offer facts, receives the proposed correction and requests the included retest. Bind the retest to the same buyer, URL and correction. Test expired requests, unchanged pages and failed corrections.
3. Verify pricing, fee share, refunds, delivery deadlines and privacy controls. Obtain independent listing approval and confirm checkout before accepting an order. Keep private attachment transfer disabled.
4. Measure support time. The seller keeps US$23.20 per US$29 order before delivery costs. At US$2 in computing and five minutes of support at US$60 an hour, contribution is US$16.20 before fixed costs. At 25 minutes the order loses US$3.80. Validate these assumptions before launch.

[Public marketplace](https://stellarfirm.ai/marketplace) · [Financial model](Financial-model.xlsx) · [Private review controls](../docs/code-review-authorization.md)
