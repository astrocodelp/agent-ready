# Try Agent Ready

[Website](https://agent-ready-phi-one.vercel.app/) · [90-second walkthrough](https://drive.google.com/file/d/1Ay6y8eFSLhYo2pYf5ROhEn9N2Mm2PFN1/view) · [Test evidence](Commerce-results.json)

Agent Ready checks whether a buyer’s agent can find the right service and reach the correct next step. Spoke Dubai is a fictional repair shop. No customer data, card, sign-in or model key is needed for the sandbox.

## As a buyer

1. On the home page enter **150** in the sample buyer’s budget. Choose **Check offer**. The tune-up costs AED 180, so the agent stops. The AED 60 flat repair is a different service.
2. Enter **200** and repeat. Choose **Review sandbox booking**. The shop offers two repairs. The requested tune-up is selected.
3. Select **Prepare booking**. Check the price, service scope and terms. You can discard the preview. Only **Approve sandbox booking** produces a receipt, with **AED 0 charged**. No real appointment is made.

## As the seller

1. Open **Test a price change** on the home page. Approve the AED 180 baseline for a buyer with an AED 200 limit.
2. Choose **Test AED 210**. The example changes both the visible and machine-readable prices. They still agree, but a saved buyer test now stops.
3. Choose **Restore AED 180**. The service fits the buyer’s budget again.

## On a company website

Enter a permitted public HTTPS service page. Inspect the seller, visible service, fixed price or quote, terms and action link. Expand **Build a service offer** for owner-reviewed HTML and JSON-LD. On a matching fixed-price offer, test a budget and save the approved file. **Retest page** compares a fresh scan. The scanner never follows the booking link, executes merchant scripts or places orders. Test the final price and destination separately.

## Reproduce the results

Use the [repository instructions](../README.md) to start the build locally. Open the [buyer](http://localhost:8787/) and [seller](http://localhost:8787/merchant/check.html) views if the public release is unavailable. On the slide labelled 04, select the image to watch the walkthrough on Google Drive.

```sh
npm ci
npm run build
npm test
node dist/cli.js retest https://agent-ready-phi-one.vercel.app/merchant/ --baseline submission/Spoke-baseline.json --html public/merchant/index.html
node submission/commerce-benchmark.mjs
node submission/benchmark.mjs
```

The [saved offer](Spoke-baseline.json) contains AED 150 and AED 200 budget tests. The command above uses the local HTML without contacting the public website.

The [commerce tests](commerce-benchmark.mjs) cover 12 decisions and eight comparisons on one fictional site. The separate [lookup benchmark](Benchmark-results.json) covers nine questions on two fictional pages. These checks do not establish customer demand, conversion or reliability on other websites. The optional hosted drafting path can use a paid model and is unnecessary for the demo.
