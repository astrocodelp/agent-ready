# Try Agent Ready

[Check a public page](https://agent-ready-phi-one.vercel.app/) · [Open the gift shop](https://agent-ready-phi-one.vercel.app/workshop/?topic=catalog) · [Watch the 100-second walkthrough](https://github.com/astrocodelp/agent-ready/raw/main/submission/Agent-Ready-Demo.mp4)

Use a current desktop browser. No sign-in, API key, installation or payment is required for these checks. Examples use fictional businesses. Keep any real customer data private.

## Find two prices in about two minutes

1. Open the gift shop. Leave the search as **date gift boxes**. Select **Run agent**.
2. Check both results against the source. The Medjool box holds 12 dates at AED 65. The Khalas box holds 24 at AED 90.
3. Open **Search results and evidence** and **How the agent checked its work**. A literal search found zero matches. One retry checked common word forms and found both boxes. The logs show the selected tool and tests.
4. Try **pistachio**. Expect zero matches. Try the changed-card example. A mismatch removes the optional agent reference while the catalog still works.
5. Review the drafts and approve one sample export. The ZIP includes source evidence and the test receipt. A new search requires another review. The live site stays unchanged.
6. In the [repair example](https://agent-ready-phi-one.vercel.app/workshop/?topic=services), check that wheel repair keeps “Price on request”. No booking or order should be possible.

## Inspect a public page and a code change

Enter `https://agent-ready-phi-one.vercel.app/workshop/` in the website check. Review the scan evidence. This hosted scan reads page content and discovery files. The [same agent’s A2A interface](https://agent-ready-phi-one.vercel.app/.well-known/agent-card.json) accepts a single public HTTPS URL for a narrower initial HTML check. Neither mode proves that an external agent can complete a transaction.

Open **Review code or a GitHub link**. Choose **Paste** and use this synthetic, unapplied PostgreSQL migration.

```sql
CREATE INDEX products_sku_idx ON products (sku);
```

Confirm permission and choose **Review locally**. Inspect the proposed guard and download the patch and pull request draft. Confirm the existing index definition manually before relying on a name check. No code runs and no database, branch or pull request changes. Try a multi-statement migration to see why it goes to manual review.

Alternatively use **GitHub** and enter [this public file](https://github.com/astrocodelp/agent-ready/blob/main/public/index.html). Only the explicit GitHub action contacts GitHub. For a local file the code stays in the browser. The public A2A route accepts no private attachments.

## Interpretation and limits

- The [nine checks](Benchmark-results.json) cover two fictional pages. Six passed with literal search and all nine after a retry. The changed card is a separate control. Run `npm ci` and `node submission/benchmark.mjs` to reproduce locally. Timing varies by machine.
- The workshop uses a local rule-based planner. Prepared HTML needs one business heading and at most 30 product or service articles. Matching handles a limited set of English word forms.
- Local search and code review do not use a paid model. Optional hosted drafting sends selected public data to an external model. Leave that step off for this walkthrough.
- Code suggestions cover a small set of explicit patterns. A developer must review the source and verify the change on staging. Private marketplace delivery, paid checkout and automated installation are unavailable.
- The workshop log, evidence and ZIP receipt are available within the example. There is no separate judge login. For a network error, retry the workshop sample or use the recording.
