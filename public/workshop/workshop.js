import { fixtures, prepare, makeKit } from "./core.js";
import { makeDraftEmail } from "../engineer-handoff.js";

const $ = (id) => document.getElementById(id);
const show = (id, on = true) => $(id).toggleAttribute("hidden", !on);
const text = (id, value) => ($(id).textContent = value);
const json = (value) => JSON.stringify(value, null, 2);
let run = null;
let revision = 0;
const ownerDraft = { goal: "", phrase: "" };
const icons = {
  shield: "M12 2l8 3v6c0 5-4 9-8 11-4-2-8-6-8-11V5l8-3zm-4 10 3 3 5-6",
  ok: "M20 6 9 17l-5-5",
  save: "M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4",
  warn: "M12 7v6m0 3h.01M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0",
};
const icon = (key, size = 18) =>
  `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${icons[key]}"/></svg>`;
function thumbnail(i, service) {
  const bg = service ? "#e4edf3" : i ? "#f4e3cd" : "#e2efe2";
  const boxes = i
    ? '<path d="M8 19 24 10l20 9-16 10Z" fill="#d79551"/><path d="M8 19v14l20 10V29Z" fill="#ad6236"/><path d="M28 29v14l16-10V19Z" fill="#854d31"/><path d="M8 23l20 10 16-10" fill="none" stroke="#573526"/><path d="M15 15l21 10v13M34 14 18 24v14" fill="none" stroke="#f8d694" stroke-width="3"/>'
    : '<path d="M9 19v14a17 8 0 0 0 34 0V19" fill="#23634e"/><ellipse cx="26" cy="19" rx="17" ry="8" fill="#45886b"/><ellipse cx="26" cy="19" rx="14" ry="6" fill="#174235"/><g fill="#bf7549">' +
      [0, 1, 2, 3, 4, 5]
        .map(
          (j) => `<ellipse cx="${19 + 7 * (j % 3)}" cy="${16.5 + 5 * Math.floor(j / 3)}" rx="3.1" ry="2.1"/>`,
        )
        .join("") +
      '</g><path d="M9 24a17 8 0 0 0 34 0" fill="none" stroke="#eeb578" stroke-width="2"/>';
  return `<svg aria-hidden="true" width="52" height="52" viewBox="0 0 52 52"><rect width="52" height="52" fill="${bg}"/>${service ? '<g fill="none" stroke="#305675" stroke-width="2.2"><circle cx="26" cy="26" r="15"/><circle cx="26" cy="26" r="3"/><path d="M26 11v12m0 6v12M11 26h12m6 0h12M15 15l9 9m4 4 9 9M15 37l9-9m4-4 9-9"/></g>' : boxes}</svg>`;
}

function add(parent, tag, value, cls = "") {
  const element = document.createElement(tag);
  element.className = cls;
  element.textContent = value;
  parent.append(element);
  return element;
}

function readInputs() {
  const key = $("site").value;
  const source =
    key === "own"
      ? {
          html: $("source").value,
          origin: $("origin").value.trim(),
          card: $("card").value,
          pin: $("pin").value.trim().toLowerCase(),
          authorized: $("right").checked,
          expectedTitles: $("empty").checked
            ? []
            : $("titles").value.trim()
              ? $("titles")
                  .value.split(/\r?\n/)
                  .map((s) => s.trim())
                  .filter(Boolean)
              : undefined,
        }
      : fixtures[key];
  return { ...source, key, goal: $("goal").value.trim(), phrase: $("phrase").value.trim() };
}

function reset() {
  ++revision;
  run = null;
  show("review", false);
  show("setup");
  show("error", false);
  show("input", false);
  text("input", "");
  $("inspect").setAttribute("aria-expanded", "false");
  $("run").disabled = false;
  $("run").innerHTML = 'Run agent <span aria-hidden="true">→</span>';
  $("approve").checked = false;
  approval();
}

function selectSite(key) {
  reset();
  $("site").value = key;
  const data = fixtures[key];
  const own = key === "own";
  show("custom", own);
  show("expected", own);
  $("goal").value = own ? ownerDraft.goal : data.goal;
  $("phrase").value = own ? ownerDraft.phrase : data.phrase;
  text("business", data.name);
  text("snippet", data.snippet);
  text("address", data.origin?.slice(8) ?? "Private local snapshot");
  text("webdesc", data.web);
  text("adesc", data.a2a);
  show("palm", key === "palm" || key === "bad");
  show("bike", key === "fix");
  $("mini").dataset.site = key;
  text(
    "disclosure",
    own ? "The workshop only reads the HTML you paste." : "This example uses fictional business details.",
  );
}

function edit() {
  reset();
  window.scrollTo(0, 0);
  $("intro").focus({ preventScroll: true });
}

function definitions(id, rows) {
  $(id).replaceChildren();
  for (const [label, detail] of rows) {
    const row = add($(id), "div", "");
    add(row, "dt", label);
    add(row, "dd", detail);
  }
}

function searchButton(parent, query, example = false) {
  const button = add(parent, "button", example ? "Try “" + query + "”" : query, "sample");
  button.type = "button";
  button.onclick = () => {
    $("query").value = query;
    search(true);
    $("query").focus({ preventScroll: true });
    $("lookup").scrollIntoView({ block: "nearest" });
  };
}

function fillEvidence(r) {
  text(
    "method",
    r.wordForms
      ? "The literal search missed a phrase. The kit checks common word forms and requires every word to appear in the same offer."
      : "Every test passed with a literal search. The kit keeps that rule.",
  );
  $("measures").replaceChildren();
  for (const test of r.tests) {
    const tr = add($("measures"), "tr", "");
    searchButton(add(tr, "td", ""), test.query);
    for (const key of ["before", "after", "expected"]) add(tr, "td", test[key]);
  }
  text(
    "limits",
    "Both columns use the same local HTML. The kit also rejected an order parameter. These tests do not measure a live site.",
  );
  definitions(
    "facts",
    JSON.parse(r.files["evidence.json"]).fields.map((field) => [field.path, field.value]),
  );
  definitions("trace", r.log);
  text(
    "api",
    "The test called " +
      r.tool.name +
      " directly. The exported script registers the tool in a browser with WebMCP support.",
  );
  text("raw", r.data.html + "\n\nAgent Card checks\n" + json(r.card));
  definitions("fixes", r.priorities);
  const names = Object.keys(r.files);
  text("file-count", "Inspect " + names.length + " drafts");
  $("artifact").replaceChildren(...names.map((name) => new Option(name, name)));
  text("code", r.files[names[0]]);
}

function reviewKit(r, example) {
  text(
    "contents",
    Object.keys(r.files).length +
      " drafts and a test receipt. Your developer can inspect the code before installing it.",
  );
  const heading = {
    matched: "Card fingerprint matched",
    rejected: "Card excluded",
    missing: "No Agent Card supplied",
  }[r.card.status];
  $("card-note").replaceChildren();
  add($("card-note"), "strong", heading);
  $("card-note").insertAdjacentHTML("beforeend", icon(r.card.status === "matched" ? "shield" : "warn"));
  text(
    "card-detail",
    r.card.status === "matched"
      ? "The website and skill match the saved card. The live endpoint is untested."
      : r.card.status === "missing"
        ? "The lookup works on its own. The kit leaves out the Agent-to-Agent link."
        : r.card.reason,
  );
  text(
    "approval-label",
    "I checked the source and approve this " + (example ? "sample" : "local") + " export only.",
  );
  text("download", example ? "Download sample ZIP" : "Download ZIP");
  $("download").insertAdjacentHTML("beforeend", icon("save"));
}

async function start() {
  reset();
  const token = revision;
  const data = readInputs();
  $("run").disabled = true;
  text("run", "Checking offers…");
  try {
    if (!crypto.subtle) throw Error("Open the workshop over HTTPS or localhost to check file fingerprints.");
    const next = await prepare(data);
    if (token !== revision) return;
    run = next;
    const example = data.key !== "own";
    const catalog = next.tool.name === "search_catalog";
    text("label", "Owner review · " + (catalog ? "Products" : "Services"));
    const sampleTitle = catalog ? "Compare gift box prices" : "Check repair services";
    text(
      "heading",
      example && data.goal === fixtures[data.key].goal
        ? sampleTitle
        : catalog
          ? "Check product details"
          : "Check service details",
    );
    text("summary", data.goal);
    text("company", next.site.name);
    text(
      "scope",
      catalog
        ? "Look up listed products. Stock and ordering are out of scope."
        : "Find listed services. Customers still need to contact the business to book.",
    );
    text("scenarioLabel", example ? "Fictional example" : "Source website");
    $("scenario").value = data.key;
    $("query").value = next.phrase;
    $("samples").replaceChildren();
    for (const query of [next.phrase, next.missing]) searchButton($("samples"), query, true);
    for (const d of $("review").querySelectorAll("details")) d.open = false;
    fillEvidence(next);
    reviewKit(next, next.data.fixture);
    await search(false);
    if (token !== revision) return;
    show("setup", false);
    show("review");
    window.scrollTo(0, 0);
    $("heading").focus({ preventScroll: true });
  } catch (e) {
    if (token !== revision) return;
    reset();
    text("error", e.message);
    show("error");
  }
}

function offer(parent, row) {
  // Extract price formatting only for the two fixed examples. An owner's
  // descriptions (including units, ranges and conditions) stay verbatim.
  const sample = run.data.key !== "own";
  const entry = add(parent, "div", "", sample ? "offer" : "offer plain");
  if (sample) entry.insertAdjacentHTML("beforeend", thumbnail(run.rows.indexOf(row), row.type === "service"));
  const detail = add(entry, "div", "");
  add(detail, "h3", row.title);
  const price = sample && row.details.match(/ (?:AED (\d+)( per box)?|Price on request)\.$/);
  add(detail, "p", price ? row.details.slice(0, price.index) : row.details);
  add(detail, "small", "Source · " + row.source);
  if (!price) return;
  if (!price[1]) {
    add(entry, "div", "Price on request", "price quote");
    return;
  }
  const amount = add(entry, "div", "", "price");
  add(amount, "span", "AED ");
  amount.append(price[1]);
  if (price[2]) add(amount, "em", price[2].trim());
}

function invalidateSearch() {
  ++revision;
  $("approve").checked = false;
  $("approve").disabled = true;
  approval();
  text("results", "Run the search to check this phrase.");
}

async function search(manual) {
  if (!run) return;
  if (manual) invalidateSearch();
  const token = revision;
  const query = $("query").value.trim();
  if (!query) {
    text("results", "Enter a product or service name.");
    $("query").focus();
    return;
  }
  try {
    const [before, after] = await Promise.all([run.baseline.execute({ query }), run.tool.execute({ query })]);
    if (token !== revision) return;
    const a = before.matches.length,
      b = after.matches.length;
    const message = !b
      ? "No matching offer on this page."
      : a === b
        ? "Found " + b + (b === 1 ? " match" : " matches") + " in the source."
        : "Found " +
          b +
          (b === 1 ? " offer" : " offers") +
          " using word forms. The exact phrase matched " +
          a +
          ".";
    const results = $("results");
    results.replaceChildren();
    const finding = add(results, "div", "", "finding" + (b ? "" : " caution") + (manual ? " enter" : ""));
    finding.insertAdjacentHTML("beforeend", icon(b ? "ok" : "warn"));
    add(finding, "span", message);
    if (run.site.skipped)
      add(
        results,
        "div",
        "Excluded " +
          run.site.skipped +
          (run.site.skipped === 1 ? " article." : " articles.") +
          " Check for hidden content, duplicate titles or missing details before sharing.",
        "finding caution",
      );
    const facts = add(results, "div", "", "facts");
    for (const row of after.matches) offer(facts, row);
    if (manual) run.manualCheck = { time: new Date().toISOString(), before: a, after: b };
    $("approve").disabled = false;
    approval();
  } catch (error) {
    if (token === revision) text("results", error.message);
  }
}

function hideEmail() {
  show("email-panel", false);
  $("email-engineer").setAttribute("aria-expanded", "false");
  text("email-preview", "");
  $("open-email").href = "mailto:";
}

function approval() {
  const yes = !!run && $("approve").checked && !$("approve").disabled;
  $("download").disabled = !yes;
  $("email-engineer").disabled = !yes;
  if (!yes) hideEmail();
  text("gate", yes ? "Approved" : "Pending");
  text("receipt", yes ? "Approved for this download only." : "Nothing is sent or published.");
}

async function download(email) {
  if (!run || $("download").disabled || !$("approve").checked) return;
  const token = revision;
  const kit = makeKit(run);
  const blob = email ? await makeDraftEmail(kit) : kit.archive;
  if (token !== revision || !$("approve").checked) return;
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = email ? kit.name.replace(/\.zip$/, ".eml") : kit.name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  $("approve").checked = false;
  ++revision;
  approval();
  text("gate", email ? "Draft created" : "ZIP created");
  text(
    "receipt",
    email
      ? "Email draft requested with the ZIP attached. Nothing was sent."
      : "ZIP requested with the receipt included. Nothing was published.",
  );
}

$("email-engineer").onclick = () => {
  if (!$("email-panel").hidden) {
    hideEmail();
    return;
  }
  if (!run || $("download").disabled) return;
  const { subject, body } = makeKit(run);
  text("email-preview", subject + "\n\n" + body);
  $("open-email").href =
    "mailto:?subject=" + encodeURIComponent(subject) + "&body=" + encodeURIComponent(body);
  $("email-engineer").setAttribute("aria-expanded", "true");
  show("email-panel");
  $("email-preview").focus();
};
$("download").onclick = () => download(false);
$("download-eml").onclick = () => download(true);
$("approve").onchange = () => {
  ++revision;
  approval();
};
$("back").onclick = edit;
$("inputs").oninput = (event) => {
  if ($("site").value === "own" && ["goal", "phrase"].includes(event.target.id))
    ownerDraft[event.target.id] = event.target.value;
  if (["origin", "source", "card", "pin"].includes(event.target.id)) $("right").checked = false;
  reset();
};
$("inputs").onsubmit = (event) => {
  event.preventDefault();
  start();
};
$("lookup").onsubmit = (event) => {
  event.preventDefault();
  search(true);
};
$("query").oninput = invalidateSearch;
$("empty").onchange = () => {
  $("titles").disabled = $("empty").checked;
};
$("artifact").onchange = () => text("code", run.files[$("artifact").value]);
$("site").onchange = () => selectSite($("site").value);
$("scenario").replaceChildren(...Array.from($("site").options, (option) => option.cloneNode(true)));
$("scenario").onchange = () => {
  const key = $("scenario").value;
  selectSite(key);
  if (key === "own") edit();
  else start();
};
$("inspect").onclick = () => {
  const d = readInputs();
  const open = $("input").hidden;
  text(
    "input",
    open ? (d.html || "Paste the public HTML first.") + "\n\nAgent Card\n" + (d.card || "Not supplied") : "",
  );
  show("input", open);
  $("inspect").setAttribute("aria-expanded", String(open));
};
$("sample").onclick = () => {
  if (
    ["origin", "source", "card", "pin"].some((key) => $(key).value) &&
    !window.confirm("Replace the entered source with the example?")
  )
    return;
  reset();
  const data = fixtures.palm;
  $("origin").value = data.origin;
  $("source").value = data.html;
  $("goal").value = ownerDraft.goal = data.goal;
  $("phrase").value = ownerDraft.phrase = data.phrase;
  $("card").value = $("pin").value = "";
  $("empty").checked = $("titles").disabled = false;
  $("titles").value = "";
  $("right").checked = false;
};
const topic = new URLSearchParams(location.search).get("topic");
selectSite(topic === "services" ? "fix" : "palm");
if (topic === "catalog" || topic === "services") start();
if (topic === "general")
  text(
    "lead",
    "Start with one customer question about a listed product or service. For anything else, use the website scan to check the page.",
  );
