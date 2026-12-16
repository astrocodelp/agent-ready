import { examples, topicAlias, hostOf, isStructured, sourceLabel, priceLabel, searchOffers, makeKit, makeZip, makeMailto, validEmail, kitFileName } from "./core.js";

const $ = (id) => document.getElementById(id);
const show = (id, on = true) => $(id).toggleAttribute("hidden", !on);
let current = null; // { page, kind, example, kit }
let revision = 0;

function el(tag, className, value) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (value !== undefined) node.textContent = value;
  return node;
}
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

function announce(message) { $("status").textContent = message; }

function fail(message) {
  show("loading", false);
  for (const id of ["found", "try", "kit"]) show(id, false);
  $("error").textContent = message;
  show("error");
  announce(message);
  setBusy(false);
}

function setBusy(on) {
  $("go").disabled = on;
  $("go").textContent = on ? "Looking…" : "Find my offers";
  $("lookup").setAttribute("aria-busy", String(on));
}

function begin() {
  show("error", false);
  for (const id of ["found", "try", "kit"]) show(id, false);
  show("loading");
  announce("Looking at your website…");
  setBusy(true);
}

function entering(node) {
  node.classList.remove("enter");
  void node.offsetWidth; // restart the rise if it already ran
  node.classList.add("enter");
  return node;
}

const OFFERS_SHOWN = 8;

function renderOffers(page) {
  const list = $("offers");
  const more = $("more-offers");
  list.replaceChildren();
  page.offers.forEach((offer, index) => {
    const li = entering(el("li", "offer"));
    if (index >= OFFERS_SHOWN) li.hidden = true;
    const main = el("div", "offer-main");
    if (offer.url) {
      const a = el("a", "offer-name", offer.name);
      a.href = offer.url;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      main.append(a);
    } else main.append(el("span", "offer-name", offer.name));
    if (offer.description) main.append(el("p", "offer-desc", offer.description));
    const side = el("div", "offer-side");
    side.append(el("span", offer.price ? "price" : "price none", priceLabel(offer)));
    side.append(el("span", isStructured(offer) ? "badge ok" : "badge warn", sourceLabel(offer)));
    li.append(main, side);
    list.append(li);
  });
  const extra = page.offers.length - OFFERS_SHOWN;
  more.hidden = extra <= 0;
  more.textContent = `Show all ${page.offers.length} offers`;
  more.setAttribute("aria-expanded", "false");
}

function render(page, { example = false, kind = "Product", query = "" } = {}) {
  show("loading", false);
  setBusy(false);
  const host = hostOf(page);
  const count = page.offers.length;
  current = { page, kind, example };
  $("found-title").textContent = count ? `Found ${plural(count, "offer")} on ${host}` : `No offers found on ${host}`;
  show("example-note", example);
  renderOffers(page);
  const weak = page.offers.filter((o) => !isStructured(o)).length;
  const warning = $("warning");
  if (weak) {
    warning.textContent = `Agents may miss ${weak === count ? (count === 1 ? "this one" : "these") : `${weak} of these`}: no structured data. The developer kit below adds it.`;
  }
  show("warning", weak > 0);
  const s = page.signals ?? {};
  const bits = [];
  if (s.llmsTxt !== undefined) bits.push(`llms.txt: ${s.llmsTxt ? "found" : "not found"}`);
  if (s.sitemap !== undefined) bits.push(`Sitemap: ${s.sitemap ? "found" : "not found"}`);
  $("signals").textContent = bits.join(" · ");
  if (!count) {
    const empty = el("li", "offer-empty", "We couldn't read any products or services from this page. Try the page that lists them, like /shop or /services. If your site loads products with JavaScript, an agent that doesn't run scripts won't see them either.");
    const scope = el("p", "offer-empty one-page", "We only read this one page. Products may be loaded by scripts or live on other pages — run a full check on the home page. ");
    const full = el("a", "", "Run a full check");
    full.id = "full-check";
    full.href = `/?url=${encodeURIComponent(page.url || "")}`;
    scope.append(full);
    empty.append(scope);
    $("offers").replaceChildren(empty);
    show("found");
    show("try", false);
    show("kit", false);
    announce("No offers found.");
    return;
  }
  entering($("found"));
  show("found");
  show("try");
  const first = page.offers[0].name.toLowerCase().split(/\s+/).slice(0, 3).join(" ");
  $("query").placeholder = example ? examples[example].query : first;
  $("query").value = query;
  show("results", false);
  show("nothing", false);
  const kit = makeKit(page, kind);
  current.kit = kit;
  $("jsonld").textContent = kit.jsonld;
  $("llms").textContent = kit.llms;
  $("kit-status").textContent = "";
  show("kit");
  announce(`Found ${plural(count, "offer")} on ${host}.`);
  if (query) runSearch();
}

function resultItem({ offer, reason, note }) {
  const li = entering(el("li", "result"));
  const head = el("div", "result-head");
  head.append(el("span", "result-name", offer.name), el("span", offer.price ? "price" : "price none", priceLabel(offer)));
  li.append(head, el("p", "reason", reason));
  if (note) li.append(el("p", "text-only", note));
  return li;
}

function runSearch() {
  if (!current) return;
  const query = $("query").value.trim();
  const out = searchOffers(query, current.page.offers);
  const note = $("nothing");
  if (out.empty) {
    show("results", false);
    note.textContent = "Type a few words a customer would use, like a product name.";
    show("nothing");
    return;
  }
  $("returned").replaceChildren(...out.returned.map(resultItem));
  $("missed").replaceChildren(...out.missed.map(resultItem));
  if (!out.returned.length) $("returned").append(el("li", "none", "Nothing."));
  if (!out.missed.length) $("missed").append(el("li", "none", "Nothing that matches."));
  show("results");
  const parts = [];
  if (!out.returned.length && !out.missed.length) parts.push(`Nothing on this page matches “${query}”. A customer asking this would find no offers.`);
  if (out.others) parts.push(`${plural(out.others, "other offer")} didn't match.`);
  note.textContent = parts.join(" ");
  show("nothing", parts.length > 0);
  announce(`${plural(out.returned.length, "offer")} returned, ${out.missed.length} missed.`);
}

async function lookup(raw) {
  const value = raw.trim();
  if (!value) {
    fail("Enter your website address, like https://your-site.com.");
    $("url").focus();
    return;
  }
  const mine = ++revision;
  begin();
  let response;
  try {
    response = await fetch(`/api/page?url=${encodeURIComponent(value)}`, { headers: { accept: "application/json" } });
  } catch {
    if (mine === revision) fail("We couldn't reach that site. Check the address and try again.");
    return;
  }
  let body = null;
  try { body = await response.json(); } catch { /* handled below */ }
  if (mine !== revision) return;
  if (response.status === 429) return fail("Lots of people are looking right now. Wait a minute and try again.");
  if (!response.ok || !body || !Array.isArray(body.offers)) {
    return fail(typeof body?.error === "string" && body.error ? body.error : "We couldn't reach that site. Check the address and try again.");
  }
  render(body);
}

function loadExample(key) {
  const example = examples[key];
  if (!example) return;
  revision++;
  show("error", false);
  $("url").value = "";
  render(structuredClone(example.page), { example: key, kind: example.kind, query: example.query });
}

function flash(message) {
  $("kit-status").textContent = message;
}

function trigger(href, download) {
  const a = document.createElement("a");
  a.href = href;
  if (download) a.download = download;
  a.rel = "noopener";
  document.body.append(a);
  a.click();
  a.remove();
}

function downloadKit() {
  if (!current?.kit) return false;
  const zip = makeZip(current.kit.files);
  const href = URL.createObjectURL(new Blob([zip], { type: "application/zip" }));
  trigger(href, kitFileName(current.kit.host));
  setTimeout(() => URL.revokeObjectURL(href), 10_000);
  return true;
}

$("more-offers").addEventListener("click", () => {
  for (const li of $("offers").querySelectorAll("li[hidden]")) li.hidden = false;
  $("more-offers").hidden = true;
  $("found-title").focus();
});
$("lookup").addEventListener("submit", (event) => { event.preventDefault(); lookup($("url").value); });
$("chips").addEventListener("click", (event) => {
  const chip = event.target.closest?.("[data-example]");
  if (chip) loadExample(chip.dataset.example);
});
$("searchForm").addEventListener("submit", (event) => { event.preventDefault(); runSearch(); });
$("download").addEventListener("click", () => { if (downloadKit()) flash("Kit downloaded."); });
$("mailForm").addEventListener("submit", (event) => {
  event.preventDefault();
  if (!current?.kit) return;
  const email = $("email").value;
  if (!validEmail(email)) { flash("Enter your developer's email address."); $("email").focus(); return; }
  downloadKit();
  trigger(makeMailto(email, current.kit));
  flash("Your email app should open with the code. Attach the zip that just downloaded.");
});
for (const button of document.querySelectorAll("[data-copy]")) {
  button.addEventListener("click", async () => {
    const text = $(button.dataset.copy).textContent;
    try {
      await navigator.clipboard.writeText(text);
      button.textContent = "Copied";
    } catch {
      const range = document.createRange();
      range.selectNodeContents($(button.dataset.copy));
      getSelection()?.removeAllRanges();
      getSelection()?.addRange(range);
      button.textContent = "Press Ctrl+C";
    }
    setTimeout(() => (button.textContent = "Copy"), 1800);
  });
}

const params = new URLSearchParams(location.search);
const topic = topicAlias[params.get("topic") ?? ""];
const target = params.get("url");
if (target) { $("url").value = target; lookup(target); }
else if (topic) loadExample(topic);
