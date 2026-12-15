import { baseline, budgetCase, compareOffers, matchOffer } from "./buyer.js";

const $ = id => document.getElementById(id);
const show = (parent, tag, text) => {
  const node = document.createElement(tag);
  node.textContent = text;
  parent.append(node);
  return node;
};

export function mountExample() {
  const form = $("example"), status = $("decision"), link = $("open-shop");
  let generation = 0;
  $("limit").addEventListener("input", () => {
    generation++;
    link.hidden = true;
    status.textContent = "Check the offer again with your new budget.";
  });
  form.addEventListener("submit", async event => {
    event.preventDefault();
    const button = form.querySelector("button");
    if (button.disabled) return;
    const run = ++generation;
    link.hidden = true;
    button.disabled = true;
    status.textContent = "Reading the shop’s public offer…";
    try {
      const response = await fetch("/api/example", { cache: "no-store" });
      const { commerce } = await response.json();
      if (run !== generation) return;
      if (!commerce) throw Error();
      const request = { currency: "AED", limit: $("limit").value, service: "Bike tune-up" };
      const result = matchOffer(commerce, request);
      const offer = commerce.offers.find(o => o.id === "tune-up");
      const price = offer?.price ? offer.currency + " " + offer.price + ". " : "";
      if (result.decision === "review" && new URL(result.offer.url).hash === "#tune-up") {
        status.textContent = price + "Within budget. Review the terms before you approve.";
        link.hidden = false;
      } else status.textContent = price + result.reason;
    } catch {
      if (run === generation) status.textContent = "The sample is unavailable. Try again shortly.";
    } finally { button.disabled = false; }
  });
}

const escape = s => s.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

// Build the visible offer and JSON-LD from one owner-confirmed set of public fields.
export function offerHtml(page, values) {
  const base = new URL(page);
  const resolve = value => {
    const target = new URL(value, base);
    if (!value || target.protocol !== "https:" || target.origin !== base.origin || target.username || target.password ||
      target.href === base.href || target.pathname === "/" || target.href.length > 300 ||
      /[?#%@\\\s]|^\/\/|(?:^|\/)\.{1,2}(?:\/|$)|\d{8}|[a-z0-9]{32}/i.test(value) || target.href.includes("%"))
      throw Error("Use two public HTTPS paths on this site without logins, queries or fragments.");
    return target.href;
  };
  const clean = s => s.trim().replace(/\s+/gu, " ");
  const { action, id, price } = values;
  const [company, name, description] = [values.company, values.name, values.description].map(clean);
  if (!company || !name || !description || !/^[a-z0-9][a-z0-9_-]{0,63}$/i.test(id) ||
      [company, name, description].some(s => /[<>@\p{C}]|https?:|javascript:|(?:\d[\s()+.-]*){8}/iu.test(s)))
    throw Error("Use plain public text, a short service ID and no contact details or links in the description.");
  const url = resolve(values.url), terms = resolve(values.terms);
  if (terms === url) throw Error("Use a separate link for service terms.");
  const quote = action === "quote";
  const priceCurrency = (values.currency ?? "").toUpperCase();
  if (!quote && (!Intl.supportedValuesOf("currency").includes(priceCurrency) || !/^(?:0|[1-9]\d{0,8})(?:\.\d{1,2})?$/.test(price)))
    throw Error("Use a fixed price such as 180.00 and a three-letter currency such as AED.");
  const schema = {
    "@context": "https://schema.org", "@type": "Service", name, description,
    provider: { "@type": "Organization", name: company }, termsOfService: terms,
    offers: { "@type": "Offer", identifier: id, url, ...(!quote && { price, priceCurrency }) },
  };
  const label = quote ? "Request a quote" : (action === "book" ? "Book " : "Buy ") + name;
  return [
    "<!-- Review on staging. Reconcile any existing provider and service markup before release. -->",
    '<article data-offer-id="' + id + '">',
    '  <p>' + escape(company) + '</p>', '  <h2>' + escape(name) + '</h2>',
    '  <p>' + escape(description) + '</p>',
    '  <p>' + (quote ? "Price on request" : priceCurrency + " " + price) + '</p>',
    '  <a href="' + escape(terms) + '">Service terms</a>',
    '  <a href="' + escape(url) + '">' + escape(label) + '</a>', '</article>',
    '<script type="application/ld+json">', JSON.stringify(schema, null, 2).replaceAll("<", "\\u003c"), '</script>', '',
  ].join("\n");
}

export function mountOffers(download) {
  const form = $("offer-form"), fields = form.elements;
  const compare = $("compare"), status = $("comparison"), changes = $("changes");
  let page, approved;
  const budgets = new Map();
  function showBudgets() {
    const queue = $("budget-queue");
    queue.hidden = budgets.size === 0;
    $("budgets").replaceChildren();
    for (const test of budgets.values())
      show($("budgets"), "li", test.id + " · " + test.currency + " " + test.limit + " · " + test.decision);
  }
  $("clear-budgets").addEventListener("click", () => {
    budgets.clear();
    showBudgets();
  });
  const service = $("service-choice"), budget = $("budget"), outcome = $("budget-result");
  function resetBudget() {
    const offer = page.commerce?.offers[Number(service.value)];
    budget.value = "";
    budget.placeholder = offer?.price ?? "";
    $("budget-label").textContent = "Maximum price" + (offer?.currency ? " in " + offer.currency : "");
    outcome.textContent = "";
  }
  service.addEventListener("change", resetBudget);
  budget.addEventListener("input", () => { outcome.textContent = ""; });
  $("budget-form").addEventListener("submit", event => {
    event.preventDefault();
    const offer = page.commerce.offers[Number(service.value)];
    if (!offer) return;
    const test = budgetCase(page.commerce, offer.id, budget.value);
    if (!test || budgets.size >= 50) {
      outcome.textContent = !test ? "Enter a valid budget such as 180.00." : "Clear the list to run more than 50 tests.";
      return;
    }
    budgets.set(test.id + ":" + test.limit, test);
    showBudgets();
    const match = matchOffer(page.commerce, { service: offer.name, currency: offer.currency, limit: budget.value });
    outcome.textContent = (match.decision === "review" ? "Ready for review. " : "Buyer stopped. ") + match.reason;
    outcome.classList.toggle("error", match.decision === "stop");
  });
  function pricing() {
    const quote = fields.namedItem("action").value === "quote";
    for (const name of ["price", "currency"]) fields.namedItem(name).disabled = quote;
  }
  fields.namedItem("action").addEventListener("change", pricing);
  form.addEventListener("submit", event => {
    event.preventDefault();
    try {
      const data = Object.fromEntries(new FormData(form));
      download("service-offer.html", offerHtml(page.url, data), "text/html");
      $("builder-status").textContent = "Review the HTML on staging. Check both links and retest the public page after release.";
    } catch (error) { $("builder-status").textContent = error.message; }
  });
  function compareNow(saved) {
    changes.replaceChildren();
    try {
      const diff = compareOffers(saved, page.url, page.commerce);
      approved = saved;
      budgets.clear();
      for (const test of saved.budgets ?? []) {
        const current = budgetCase(page.commerce, test.id, test.limit);
        if (current?.currency === test.currency) budgets.set(current.id + ":" + current.limit, current);
      }
      showBudgets();
      status.textContent = diff.length ? "Review these changes before continuing." : "All approved offer fields match this scan.";
      for (const change of diff) show(changes, "li", change);
    } catch (error) {
      status.textContent = error.message;
      approved = undefined;
    }
  }
  $("restore").addEventListener("change", async event => {
    const file = event.target.files[0], snapshot = page;
    if (!file) return;
    event.target.value = "";
    try {
      if (file.size > 256 * 1024) throw Error();
      const saved = JSON.parse(await file.text());
      if (snapshot === page) compareNow(saved);
    } catch {
      if (snapshot !== page) return;
      approved = undefined;
      changes.replaceChildren();
      status.textContent = "Choose an Agent Ready JSON baseline under 256 KiB.";
    }
  });
  $("approve-offers").addEventListener("click", () => {
    const saved = baseline(page.url, page.commerce, [...budgets.values()]);
    if (!saved) return;
    approved = saved;
    download("offers.json", JSON.stringify(saved, null, 2), "application/json");
    status.textContent = "Baseline saved. Retest here or load the file after your next release.";
    changes.replaceChildren();
  });
  $("retest").addEventListener("click", () => {
    $("url").value = page.url;
    $("scan-form").requestSubmit();
  });
  return scan => {
    $("commerce").hidden = !("commerce" in scan);
    if (!("commerce" in scan)) return;
    budgets.clear();
    showBudgets();
    const same = page?.url === scan.url;
    page = scan;
    if (!same) {
      approved = undefined;
      compare.open = false;
      $("builder").open = false;
    }
    const report = scan.commerce;
    const offers = report?.offers ?? [], found = offers.filter(o => o.url && !o.blockers.length);
    $("seller").textContent = report ? (report.company || "Seller unconfirmed") + " · " + scan.url : scan.generationBlocked;
    $("buyer-title").textContent = !report ? "Offer check unavailable" : !offers.length ? "No structured offers found"
      : found.length + " of " + offers.length + (offers.length === 1 ? " offer has" : " offers have") + " a matching link";
    const list = $("catalog");
    list.replaceChildren();
    for (const issue of report?.blockers ?? []) show(list, "p", issue);
    for (const o of offers) {
      const row = show(list, "article", "");
      show(row, "h3", o.name + (o.price ? " · " + o.currency + " " + o.price : o.action === "quote" ? " · Price on request" : ""));
      if (o.description) show(row, "p", o.description);
      if (o.terms) show(row, "small", "Terms · " + o.terms);
      if (o.url) show(row, "small", ({ buy: "Checkout", book: "Booking", quote: "Quote" })[o.action] + " · " + o.url);
      for (const issue of o.blockers) show(row, "p", issue).className = "error";
    }
    service.replaceChildren();
    offers.forEach((offer, i) => {
      if (offer.price && offer.action !== "quote" && offer.url) show(service, "option", offer.name).value = String(i);
    });
    $("budget-test").hidden = service.options.length === 0;
    $("budget-test").open = false;
    resetBudget();
    $("builder").hidden = !report;
    form.reset();
    fields.namedItem("company").value = report?.company ?? "";
    pricing();
    $("builder-status").textContent = "";
    $("approve-offers").disabled = !baseline(scan.url, report);
    changes.replaceChildren();
    status.textContent = $("approve-offers").disabled ? "Resolve all offer checks to save a new baseline." : "";
    if (approved) {
      compare.open = true;
      compareNow(approved);
    }
  };
}
