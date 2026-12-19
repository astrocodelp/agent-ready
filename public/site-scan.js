// Renders the website report. Everything from the scan is untrusted text:
// it only ever goes into the page with textContent, never as markup.
import { makeZip } from "./engineer-handoff.js";

const $ = id => document.getElementById(id);
const SEVERITY = { high: 0, medium: 1, low: 2 };
const SEVERITY_LABEL = { high: "High priority", medium: "Medium priority", low: "Low priority" };
const LANGUAGE = { html: "HTML", json: "JSON", text: "Text", xml: "XML" };
const MIME = { html: "text/html", json: "application/json", text: "text/plain", xml: "application/xml" };
const VERDICT = { pass: "Pass", partial: "Needs work", fail: "Failing" };
const PILLARS = { discover: "Discover", list: "List", buy: "Buy" };
// Mail clients and browsers refuse very long mailto links, so the whole href stays under this.
export const MAIL_LIMIT = 1900;
const kitName = host => `agent-ready-fixes-${host.toLowerCase().replace(/[^a-z0-9.-]/g, "-").slice(0, 100)}.zip`;

function add(parent, tag, text = "", className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  parent.append(node);
  return node;
}
const text = value => (typeof value === "string" ? value.trim() : "");
const strings = value => (Array.isArray(value) ? value.filter(item => typeof item === "string" && item) : []);
const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;

// ---------------------------------------------------------------- report data

function safePath(name) {
  return String(name ?? "").replace(/\\/g, "/").split("/")
    .filter(part => part && part !== "." && part !== "..").join("/")
    .replace(/[^A-Za-z0-9._/-]/g, "-").slice(0, 120);
}

function snippetOf(value) {
  if (!value || typeof value !== "object" || typeof value.code !== "string" || !value.code.trim()) return null;
  const lang = Object.hasOwn(LANGUAGE, value.lang) ? value.lang : "text";
  return { file: safePath(value.file) || `fix.${lang === "text" ? "txt" : lang}`, lang, code: value.code, where: text(value.where) };
}

function toFix(item, index) {
  return {
    index,
    title: text(item.title),
    why: text(item.why) || text(item.fix),
    pages: strings(item.pages ?? item.urls),
    severity: Object.hasOwn(SEVERITY, item.severity) ? item.severity : "medium",
    snippet: snippetOf(item.snippet),
    retest: text(item.retest),
  };
}

/**
 * Fixes in order of severity: the AI's fixes and the rule findings together. When an AI fix and a
 * finding write the same file, one card shows the AI title and explanation with the finding's pages.
 */
export function fixesOf(report) {
  const usable = list => (Array.isArray(list) ? list : []).filter(item => item && typeof item === "object" && text(item.title));
  const findings = usable(report?.findings).map(toFix);
  const taken = new Set();
  const fixes = usable(report?.aiFixes).map((item, i) => {
    const fix = toFix(item, i);
    const match = fix.snippet && findings.find(f => !taken.has(f) && f.snippet?.file === fix.snippet.file);
    if (!match) return fix;
    taken.add(match);
    return {
      ...fix,
      pages: match.pages.length ? match.pages : fix.pages,
      snippet: match.snippet,
      retest: match.retest || fix.retest,
    };
  });
  const count = fixes.length;
  fixes.push(...findings.filter(f => !taken.has(f)).map((f, i) => ({ ...f, index: count + i })));
  return fixes.sort((a, b) => SEVERITY[a.severity] - SEVERITY[b.severity] || a.index - b.index);
}

function pillarKey(category) {
  const value = String(category ?? "").toLowerCase();
  if (value === "discovery") return "discover";
  if (/buy|journey|checkout|cart|book|quote|terms|action|purchase|handoff|payment/.test(value)) return "buy";
  if (/discover|crawl|robots|sitemap|llms|index|access|read|find/.test(value)) return "discover";
  return "list";
}

const ALL_CLEAR = {
  discover: "Agents can find and read your pages.",
  list: "Your products and prices are clear on the page.",
  buy: "A buyer can reach a clear next step.",
};

/** Verdicts for Discover, List and Buy. Uses the report's own when it has them. */
export function pillarsOf(report) {
  const findings = Array.isArray(report?.findings) ? report.findings : [];
  const pages = Array.isArray(report?.pages) ? report.pages : [];
  const noPages = pages.length > 0 && !pages.some(page => page?.status === "checked");
  return Object.keys(PILLARS).map(key => {
    const given = report?.pillars?.[key];
    if (given && Object.hasOwn(VERDICT, given.verdict)) {
      return { key, verdict: given.verdict, summary: text(given.summary) || VERDICT[given.verdict] };
    }
    if (noPages) return { key, verdict: "fail", summary: "We couldn’t read any pages to check." };
    const mine = findings.filter(item => pillarKey(item?.category) === key);
    if (!mine.length) return { key, verdict: "pass", summary: ALL_CLEAR[key] };
    const verdict = mine.some(item => item.severity === "high") ? "fail" : "partial";
    return { key, verdict, summary: `${plural(mine.length, "fix")} to make. Start with: ${text(mine[0].title)}` };
  });
}

function fixText(fix, number) {
  const lines = [`${number}. ${fix.title} (${fix.severity} priority)`];
  if (fix.why) lines.push(fix.why);
  if (fix.pages.length) lines.push(`Pages: ${fix.pages.slice(0, 5).join(", ")}${fix.pages.length > 5 ? ` and ${fix.pages.length - 5} more` : ""}`);
  if (fix.snippet) {
    lines.push("", `File: ${fix.snippet.file}`);
    if (fix.snippet.where) lines.push(`Where to paste: ${fix.snippet.where}`);
    lines.push(fix.snippet.code.trimEnd());
  }
  return lines.join("\n");
}

/** The email: subject and a body trimmed so the whole encoded mailto link is at most MAIL_LIMIT characters. */
export function buildMail(host, fixes, email = "") {
  const subject = `Agent Ready fixes for ${host}`;
  const full = [`Here are the fixes from the Agent Ready check of ${host}.`, ...fixes.map((fix, i) => fixText(fix, i + 1))].join("\n\n");
  const to = encodeURIComponent(email.replace(/[\s?&#]/g, "")).replace(/%40/g, "@");
  const href = body => `mailto:${to}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  if (href(full).length <= MAIL_LIMIT) return { subject, body: full, truncated: false, href: href(full) };
  const note = `…\n\nFull code is in the attached download (${kitName(host)}).`;
  const make = length => {
    let cut = full.slice(0, length).trimEnd();
    // Never split a surrogate pair: encodeURIComponent throws on a lone half.
    if (/[\ud800-\udbff]$/.test(cut)) cut = cut.slice(0, -1);
    return cut + note;
  };
  let low = 0, high = full.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (href(make(mid)).length <= MAIL_LIMIT) low = mid; else high = mid - 1;
  }
  const body = make(low);
  return { subject, body, truncated: true, href: href(body) };
}

/** Files for the ZIP. The report's own bundle wins; otherwise one file per snippet. */
export function filesOf(report, fixes) {
  const files = new Map();
  const put = (name, code) => {
    let path = safePath(name) || "fix.txt";
    if (path.toLowerCase() === "readme.md") path = "fix-" + path;
    for (let n = 2; files.has(path); n++) path = path.replace(/(\.[^./]*)?$/, `-${n}$1`);
    files.set(path, code);
  };
  const bundle = Array.isArray(report?.bundle) ? report.bundle : [];
  for (const entry of bundle) if (entry && typeof entry.code === "string" && entry.code.trim()) put(entry.file, entry.code);
  if (!files.size) for (const fix of fixes) if (fix.snippet) put(fix.snippet.file, fix.snippet.code);
  return files;
}

/** A readable list of the fixes and files, for the top of the ZIP. */
export function readmeOf(host, report, fixes, files) {
  const lines = [`# Agent Ready fixes for ${host}`, ""];
  if (report?.checkedAt) lines.push(`Checked ${report.checkedAt}`, "");
  lines.push("Review each change on a test copy of your site before you publish it.", "", "## Fixes", "");
  if (!fixes.length) lines.push("No fixes were needed on the pages we checked.");
  fixes.forEach((fix, i) => {
    lines.push(`${i + 1}. ${fix.title} (${fix.severity} priority)`);
    if (fix.why) lines.push(`   ${fix.why}`);
    if (fix.snippet) lines.push(`   Code: ${fix.snippet.file}${fix.snippet.where ? ` - ${fix.snippet.where}` : ""}`);
    if (fix.pages.length) lines.push(`   Pages: ${fix.pages.join(", ")}`);
    lines.push("");
  });
  if (files.size) lines.push("## Files", "", ...[...files.keys()].map(path => `- ${path}`), "");
  return lines.join("\n");
}

/** The ZIP as a Blob: README.md followed by the files. */
export function buildKit(host, report, fixes) {
  const files = filesOf(report, fixes);
  return {
    name: kitName(host),
    files,
    blob: makeZip(new Map([["README.md", readmeOf(host, report, fixes, files)], ...files])),
  };
}

// ------------------------------------------------------------------ rendering

function codeBlock(parent, snippet, download) {
  const figure = add(parent, "figure", "", "code");
  const bar = add(figure, "div", "", "code-bar");
  add(bar, "span", snippet.file, "code-file");
  add(bar, "span", LANGUAGE[snippet.lang], "code-lang");
  const copy = add(bar, "button", "Copy", "quiet copy");
  copy.type = "button";
  const save = add(bar, "button", "Download", "quiet");
  save.type = "button";
  const pre = add(figure, "pre");
  pre.tabIndex = 0;
  pre.setAttribute("aria-label", `Code for ${snippet.file}`);
  const code = add(pre, "code");
  for (const line of snippet.code.replace(/\s+$/, "").split("\n")) add(code, "span", line, "line");
  if (snippet.where) {
    const where = add(figure, "p", "", "where");
    add(where, "strong", "Where to paste: ");
    where.append(snippet.where);
  }
  let timer;
  copy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(snippet.code);
      copy.textContent = "Copied";
    } catch {
      copy.textContent = "Select and copy";
    }
    clearTimeout(timer);
    timer = setTimeout(() => (copy.textContent = "Copy"), 1500);
  });
  save.addEventListener("click", () => download(snippet.file.split("/").pop(), snippet.code, MIME[snippet.lang]));
}

function showFix(list, fix, number, download) {
  const item = add(list, "li", "", "fix");
  add(item, "p", `${number}. ${SEVERITY_LABEL[fix.severity]}`, `caption sev-${fix.severity}`);
  add(item, "h4", fix.title);
  if (fix.why) add(item, "p", fix.why, "why");
  if (fix.pages.length) {
    const pages = add(item, "details", "", "affected");
    add(add(pages, "summary"), "span", `Affects ${plural(fix.pages.length, "page")}`);
    const urls = add(pages, "ul");
    for (const url of fix.pages) add(urls, "li", url);
  }
  if (fix.snippet) codeBlock(item, fix.snippet, download);
  if (fix.retest) add(item, "p", `To check: ${fix.retest}`, "hint");
}

function showPages(pages) {
  const body = $("pages-body");
  body.replaceChildren();
  for (const page of pages) {
    const row = add(body, "tr");
    const cell = add(row, "td");
    add(cell, "span", page.title || page.url, "page-title");
    if (page.title) add(cell, "small", page.url);
    const skipped = page.status === "skipped";
    if (skipped && page.reason) add(cell, "small", page.reason, "reason");
    add(add(row, "td"), "span", skipped ? "Skipped" : "Checked", skipped ? "state skipped" : "state");
    add(row, "td", skipped ? "–" : String(page.offers ?? 0), "num-col");
  }
}

const DISCOVERY_FILES = [
  ["robots", "/robots.txt"],
  ["llmsTxt", "/llms.txt"],
  ["promptTxt", "/prompt.txt"],
  ["sitemap", "/sitemap.xml"],
  ["agentCard", "A2A · /.well-known/agent-card.json"],
  ["aiCatalog", "AI Catalog · /.well-known/ai-catalog.json"],
  ["openapi", "OpenAPI · /openapi.json"],
  ["oauth", "OAuth metadata · /.well-known/oauth-*"],
  ["serverCard", "MCP server card · /mcp/server-card"],
  ["nlweb", "NLWeb · /ask"],
  ["markdownMirror", "Markdown mirror · link alternate"],
  ["mcp", "MCP · /.well-known/mcp.json"],
  ["webmcp", "WebMCP · page source"],
];
const FILE_STATE = {
  found: "Found",
  absent: "Not found",
  missing: "Not found",
  unverified: "Couldn't check",
  unavailable: "Couldn't check",
};

function showFiles(signals) {
  const section = $("files");
  const body = $("files-body");
  body.replaceChildren();
  if (!signals || typeof signals !== "object") {
    section.hidden = true;
    return;
  }
  section.hidden = false;
  for (const [key, path] of DISCOVERY_FILES) {
    const state = typeof signals[key] === "string" && Object.hasOwn(FILE_STATE, signals[key]) ? signals[key] : "unverified";
    const row = add(body, "tr");
    add(row, "td", path, "page-title");
    add(row, "td", FILE_STATE[state], state === "found" ? "state" : "state skipped");
  }
}

const STANDARD_STATUS = {
  pass: "Pass",
  partial: "Partial",
  fail: "Fix",
  unverified: "Couldn’t check",
  "not-applicable": "Not applicable",
};

function showStandard(standard) {
  const section = $("standard");
  const list = $("standard-list");
  const summary = $("standard-summary");
  if (!standard || !Array.isArray(standard.checks) || !standard.checks.length) {
    section.hidden = true;
    return;
  }
  section.hidden = false;
  list.replaceChildren();
  const counts = standard.summary ?? {};
  summary.textContent = [
    `Standard v${text(standard.version) || "2.0.1"}`,
    `${counts.pass ?? 0} pass`,
    ...(counts.partial ? [`${counts.partial} partial`] : []),
    ...(counts.fail ? [`${counts.fail} fail`] : []),
    ...(counts.unverified ? [`${counts.unverified} couldn’t check`] : []),
    ...(counts.notApplicable ? [`${counts.notApplicable} not applicable`] : []),
    counts.conforms ? "Meets every MUST" : "MUST gaps: " + strings(counts.mustFail).join(", "),
  ].join(" · ");
  for (const check of standard.checks) {
    if (!check || typeof check !== "object") continue;
    const status = Object.hasOwn(STANDARD_STATUS, check.status) ? check.status : "unverified";
    const item = add(list, "li", "", `standard-check ${status}`);
    const head = add(item, "p", "", "standard-head");
    add(head, "span", text(check.id), "standard-id");
    add(head, "span", text(check.level), "standard-level");
    add(head, "strong", text(check.title));
    add(item, "span", STANDARD_STATUS[status], "standard-status");
    if (text(check.evidence)) add(item, "p", text(check.evidence), "hint");
  }
}

/** Fill in the report. `deps.download(name, content, type)` saves a file. */
export function showReport(url, report, deps) {
  const pages = Array.isArray(report.pages) ? report.pages.filter(page => page && typeof page.url === "string") : [];
  const checked = pages.filter(page => page.status === "checked").length;
  const skipped = pages.length - checked;
  const host = new URL(url).hostname;
  const fixes = fixesOf(report);
  const time = new Date(report.checkedAt);
  $("report-title").textContent = host;
  $("report-meta").textContent = [
    plural(checked, "page") + " checked",
    ...(skipped ? [`${skipped} skipped`] : []),
    ...(report.more ? [plural(report.more, "more link") + " not checked"] : []),
    ...(Number.isNaN(time.getTime()) ? [] : [time.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })]),
  ].join(" · ");

  const stopped = !checked;
  $("report-stop").hidden = !stopped;
  $("report-stop").textContent = stopped ? pages.find(page => page.reason)?.reason
    || "We couldn’t read any public pages. Check the address and try again." : "";
  $("report-body").hidden = stopped;

  const grid = $("pillars");
  grid.replaceChildren();
  for (const pillar of pillarsOf(report)) {
    const card = add(grid, "li", "", `pillar ${pillar.verdict}`);
    add(card, "h3", PILLARS[pillar.key]);
    add(card, "span", VERDICT[pillar.verdict], "verdict");
    add(card, "p", pillar.summary);
  }

  const list = $("fix-list");
  list.replaceChildren();
  fixes.forEach((fix, index) => showFix(list, fix, index + 1, deps.download));
  $("fix-empty").hidden = fixes.length > 0;
  $("fix-actions").hidden = !fixes.length;
  $("fixes-title").textContent = fixes.length ? `Fixes (${fixes.length})` : "Fixes";
  $("email-form").hidden = true;
  $("email-toggle").setAttribute("aria-expanded", "false");

  $("pages-summary").textContent = `Pages we checked (${pages.length})`;
  showPages(pages);
  showFiles(report.signals);
  showStandard(report.standard);
  $("model-note").textContent = report.analysis === "nexus"
    ? `Checked by ${text(report.model) || "an AI model"} on Fireworks`
    : "Checked with automated rules";

  const kit = () => buildKit(host, report, fixes);
  const saveKit = () => {
    const { name, blob } = kit();
    deps.download(name, blob, "application/zip");
  };
  $("download-all").onclick = saveKit;
  $("email-toggle").onclick = () => {
    const form = $("email-form");
    form.hidden = !form.hidden;
    $("email-toggle").setAttribute("aria-expanded", String(!form.hidden));
    if (!form.hidden) $("email").focus();
  };
  $("email-form").onsubmit = event => {
    event.preventDefault();
    const input = $("email");
    if (!input.checkValidity()) {
      $("email-note").textContent = "Enter your developer’s email address.";
      input.setAttribute("aria-invalid", "true");
      input.focus();
      return;
    }
    input.removeAttribute("aria-invalid");
    const mail = buildMail(host, fixes, input.value.trim());
    saveKit();
    $("email-note").textContent = mail.truncated
      ? "The email has the first part of the code. Attach the download for the full code."
      : "Your download started. Attach it to the email if you want the code as files.";
    deps.openMail(mail.href);
  };

  const section = $("report");
  section.classList.remove("enter");
  section.hidden = false;
  void section.offsetWidth;
  section.classList.add("enter");
  $("report-title").focus({ preventScroll: true });
  section.scrollIntoView?.({ block: "start" });
}

// ------------------------------------------------------------------ requests

async function requestReport(url, signal, progress) {
  const response = await fetch("/api/site-scan", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/x-ndjson" },
    body: JSON.stringify({ url }),
    signal,
  });
  if (!response.ok || !response.body) {
    const body = await response.json().catch(() => ({}));
    throw Error(body.error || "We couldn’t check this site. Check the address and try again.");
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
        if (event.type === "error") throw Error(event.error || "The check failed. Please try again.");
        if (event.type === "progress") progress(event.checked, event.total);
        if (event.type === "result") return event.report;
      }
    }
  } finally {
    reader.releaseLock();
  }
  throw Error("The check ended early. Check your connection and try again.");
}

export function mountSiteScan(deps) {
  const status = $("scan-status"), meter = $("scan-progress"), row = $("scan-progress-row");
  const button = $("scan-button");
  let controller;
  $("scan-cancel").addEventListener("click", () => controller?.abort());
  return {
    setBusy(busy) {
      button.textContent = busy ? "Checking…" : "Check my site";
      row.classList.toggle("idle", !busy);
    },
    clear() {
      $("report").hidden = true;
      $("report").classList.remove("enter");
    },
    async run(url) {
      controller = new AbortController();
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(90_000)]);
      status.textContent = "Finding your pages…";
      meter.max = 1;
      meter.value = 0;
      try {
        const report = await requestReport(url, signal, (checked, total) => {
          if (!total) return;
          meter.max = total;
          meter.value = checked;
          status.textContent = checked < total ? `Checked ${checked} of ${total} pages` : "Reading the results…";
        });
        signal.throwIfAborted();
        // The server's total is only an upper bound. Finish on what was actually checked.
        const count = Array.isArray(report?.pages) ? report.pages.length : 0;
        if (count) {
          meter.max = count;
          meter.value = count;
          status.textContent = `Checked ${plural(count, "page")}`;
        } else {
          meter.value = meter.max;
          status.textContent = "";
        }
        showReport(url, report, deps);
      } catch (error) {
        if (signal.aborted) {
          if (controller.signal.aborted) throw controller.signal.reason;
          throw Error("This site took too long to check. Please try again.");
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
