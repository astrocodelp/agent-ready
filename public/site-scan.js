// Treat titles, paths and extracted evidence as text. Retests go through the
// existing public-page checker and never follow a buying link.
const $ = id => document.getElementById(id);
function add(parent, tag, text = "", className) {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  parent.append(node);
  return node;
}

async function requestReport(url, nexus, signal, progress) {
  const response = await fetch("/api/site-scan", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/x-ndjson" },
    body: JSON.stringify({ url, nexus }),
    signal,
  });
  if (!response.ok || !response.body) {
    const body = await response.json().catch(() => ({}));
    throw Error(body.error || "We couldn’t scan this site. Check the address and try again.");
  }
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done && !buffer) break;
      buffer += done ? "\n" : value;
      const lines = buffer.split("\n");
      buffer = lines.pop();
      for (const line of lines) {
        if (!line.trim()) continue;
        const event = JSON.parse(line);
        if (event.type === "error") throw Error(event.error || "The scan failed. Please try again.");
        if (event.type === "progress") progress(event.checked, event.total);
        if (event.type === "result") return event.report;
      }
    }
  } finally {
    reader.releaseLock();
  }
  throw Error("The scan ended early. Check your connection and try again.");
}

function showFinding(parent, finding) {
  const row = add(parent, "article", "", "site-finding");
  const count = finding.urls.length;
  const category = finding.category === "catalog" ? "Catalog" : "Buyer journey";
  add(row, "small", category + " · " + finding.severity + " priority", "caption");
  add(row, "h4", finding.title);
  add(row, "p", finding.fix);
  const proof = add(row, "details");
  add(proof, "summary", "Evidence from " + count + (count === 1 ? " page" : " pages"));
  for (const detail of finding.evidence) add(proof, "p", detail);
  const list = add(proof, "ul", "", "site-paths");
  for (const url of finding.urls) add(list, "li", url);
  const retest = add(proof, "p");
  add(retest, "strong", "How to retest. ");
  retest.append(finding.retest);
}

function showPage(page, number, retest) {
  const row = add($("site-pages"), "details", "", "section");
  const summary = add(row, "summary");
  const title = add(summary, "span", "Page " + number + (page.title ? " · " + page.title : ""));
  add(title, "small", page.url);
  if (page.status === "skipped") {
    add(summary, "span", "Skipped", "section-score error");
    add(row, "p", page.reason || "This page could not be checked.");
    return;
  }
  add(summary, "span", page.offers + (page.offers === 1 ? " offer" : " offers"), "section-score");
  for (const detail of page.evidence) add(row, "p", detail);
  const button = add(row, "button", "Retest this page");
  button.type = "button";
  button.addEventListener("click", () => retest(page.url));
}

function showReport(url, report, retest) {
  const { pages, findings, analysis, more } = report;
  const checked = pages.filter(page => page.status === "checked").length;
  $("site-title").textContent = new URL(url).hostname;
  $("site-summary").textContent = [
    checked + (checked === 1 ? " page checked" : " pages checked"),
    pages.length - checked + " skipped",
    ...(more ? [more + (more === 1 ? " more link found" : " more links found")] : []),
  ].join(" · ");
  const source = analysis === "nexus" ? (report.analysisCached ? "Reused Nexus ranking" : "Prioritized by Nexus")
    : analysis === "fallback" ? "Nexus ranking unavailable. Showing automated checks." : "Automated checks";
  const time = new Date(report.checkedAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  $("site-source").textContent = (report.cached ? "Cached report from " : "Checked ") + time + " · " + source;
  // An ordinary www redirect or a trailing slash can change the recorded URL.
  const normalized = value => value.replace(/^https:\/\/www\./, "https://").replace(/\/$/, "");
  $("site-missing").hidden = !pages.length || pages.some(page => normalized(page.url) === normalized(url));
  $("site-review-link").hidden = !more;
  const fixes = $("site-findings");
  fixes.replaceChildren();
  if (!checked) add(fixes, "p", "We couldn’t verify any pages. Review the reasons in the page list, then try a public page.");
  else if (!findings.length) add(fixes, "p", "No issues surfaced in the checked pages. Confirm the final prices and destinations before sending buyers there.");
  for (const finding of findings.slice(0, 3)) showFinding(fixes, finding);
  if (findings.length > 3) {
    const rest = add(fixes, "details", "", "site-more");
    const count = findings.length - 3;
    add(rest, "summary", count + (count === 1 ? " more finding" : " more findings"));
    for (const finding of findings.slice(3)) showFinding(rest, finding);
  }
  $("site-pages").replaceChildren();
  pages.forEach((page, index) => showPage(page, index + 1, retest));
  $("site-progress").hidden = true;
  $("site-report").hidden = false;
  $("site-title").focus({ preventScroll: true });
  $("site-report").scrollIntoView?.({ block: "start" });
}

export function mountSiteScan(download, retest) {
  const scope = $("scan-scope"), nexus = $("site-nexus"), status = $("scan-status");
  const button = $("scan-button"), meter = $("site-meter");
  let report, controller;
  function setBusy(busy) {
    const site = $("scope-site").checked;
    scope.disabled = busy;
    nexus.disabled = busy || !site;
    button.textContent = busy ? "Checking…" : site ? "Check site" : "Check page";
    for (const action of $("site-pages").querySelectorAll("button")) action.disabled = busy;
    $("site-progress").hidden = !site || !busy;
    if (!busy) nexus.checked = false;
  }
  function changeScope() {
    $("site-options").hidden = !$("scope-site").checked;
    setBusy(false);
  }
  function selectPage() {
    $("scope-page").checked = true;
    changeScope();
  }
  scope.addEventListener("change", changeScope);
  selectPage();
  $("site-cancel").addEventListener("click", () => controller?.abort());
  $("site-download").addEventListener("click", () => {
    if (report) download("agent-ready-site.json", JSON.stringify(report, null, 2), "application/json");
  });
  return {
    selectPage,
    setBusy,
    clear() {
      report = null;
      $("site-report").hidden = true;
      $("site-findings").replaceChildren();
      $("site-pages").replaceChildren();
    },
    async run(url) {
      controller = new AbortController();
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(55_000)]);
      status.textContent = "Finding public product and service pages…";
      meter.removeAttribute("value");
      try {
        report = await requestReport(url, nexus.checked, signal, (checked, total) => {
          if (!total) return;
          meter.max = total;
          meter.value = checked;
          status.textContent = checked < total ? `Checking pages… ${checked} of ${total} processed.` : "Preparing the report…";
        });
        signal.throwIfAborted();
        status.textContent = "";
        showReport(url, report, page => {
          selectPage();
          retest(page);
        });
      } catch (error) {
        if (signal.aborted) {
          if (controller.signal.aborted) throw controller.signal.reason;
          throw Error("This site took too long to check. Try one page instead.");
        }
        if (error instanceof SyntaxError || error instanceof TypeError) {
          throw Error("The report didn’t arrive. Check your connection and try again.");
        }
        throw error;
      } finally {
        controller = undefined;
      }
    },
  };
}
