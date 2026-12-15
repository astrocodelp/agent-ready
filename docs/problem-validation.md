# Can a buyer’s agent find the right service and price?

A rider in Dubai asks an assistant to book a tune-up with a budget of AED 200. A shop lists a tune-up for AED 180 and a flat repair for AED 60. If the assistant pairs the cheaper price with the wrong job, the rider receives a bad quote. If the shop raises both its displayed and structured tune-up price to AED 210, those figures agree but the service no longer fits the buyer’s budget.

This is a fictional example. Agent Ready checks the published offer, asks a human to review the next step and lets a merchant replay the same budget after a release. Whether these checks save time or recover actual bookings still needs customer evidence.

## What the research shows

In [Ora's October 2026 study](https://ora.ai/blog/ax-is-the-new-aeo), answers to pricing questions scored **60.4% for factual accuracy** when agents used the business's own pages exclusively. The remaining answers scored **36.9%**. That is a 23.5 percentage point gap.

The researchers compared answers for the same business, agent setup and question type. Their matched analysis across question types covered 196 combinations across 90 businesses. Pricing was a subset. Each requested fact received full, partial or zero credit. A score of 60.4% does not mean that 60.4% of buyers received a fully correct answer. See [the grading method](https://arxiv.org/pdf/2609.34951#page=6) and [Table 5](https://arxiv.org/pdf/2609.34951#page=11).

In [a separate Ora test](https://ora.ai/blog/what-agents-do-on-wordpress), agents fully answered 39% of 400 requests across 40 WordPress sites hosted by Elementor. They partly answered another 34%. Those results describe that set of sites and tasks.

Both studies give us a reason to check what an assistant can retrieve from a business's own page. They leave two questions open. How often does an assistant reach the correct offer and buying step on real websites? Will owners pay for installation or ongoing checks?

## What the buyer tests demonstrate

On one fictional service page, [12 scripted decisions](../submission/Commerce-results.json) matched the expected outcome. Four went to review and eight stopped. Six changes triggered review and two control comparisons passed. The [reproduction script](../submission/commerce-benchmark.mjs) uses local files. It cannot establish how a third-party assistant behaves in production.

## What the workshop demonstrates

The fictional gift shop uses a fixed HTML page. Both searches read the same page. One matches literal phrases. The other accepts a short list of equivalent word forms and requires every word in the same offer.

| Customer search | Literal matches | Kit matches | Source check |
| --- | ---: | ---: | --- |
| date gift boxes | 0 | 2 | AED 65 for 12 dates and AED 90 for 24 dates |
| Medjool gift box | 1 | 1 | The title and description match the first article |
| pistachio | 0 | 0 | No substitute |
| wheel repairs, on the service page | 0 | 1 | The shop requires a quote |

The [workshop tests](../src/workshop.test.ts) exercise the local function and exported script. These examples demonstrate lookup behavior. They provide no estimate of real agent traffic, revenue, customer adoption or willingness to pay.

## How to measure demand with merchants

Start with five UAE merchants who publish prices or service descriptions. Ask each for recent customer questions, the correct answer and the page that supports it. Remove personal details. Get permission before testing on a staging copy.

1. Choose ten questions per business before running the test. Include a missing product, an unknown price and an attempt to place an order.
2. Run the same prompts with the same supported assistant on two staging copies. One has the ordinary page. The other adds the approved service card, structured offer and handoff. Alternate which copy runs first and start each conversation fresh.
3. Have the owner grade results without knowing which version produced them. Record the exact item, price, unit, source, terms, destination and any unsupported claim. Count an explicit "price on request" as correct when the source says so.
4. Report fully correct answers out of all attempts for each version, missing facts, invented prices and blocked actions. Keep failures in the denominator. Time the manual process, installation and review separately. Test one deliberate price change and one broken link per site. Record any unapproved action as a failure.
5. Offer a specific paid installation after the owner has seen the result. Track quotes requested, offers accepted, installations completed and payments received separately. Ask declined buyers what they do today.

The first useful customer story will be one an owner can verify with a page, a dated customer question and an answer they approved.
