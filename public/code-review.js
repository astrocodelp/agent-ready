import { inspectCode, isMigration, LIMIT, supportedFile, textOnly, tooLarge } from "./review-core.js";

// Accept canonical public permalinks only. Never fetch the URL supplied by the visitor.
export function githubRequest(link) {
  const match = /^https:\/\/github\.com\/([a-z0-9][a-z0-9-]{0,38})\/([\w][\w.-]{0,99})\/(blob|pull)\/([\w./-]+)$/i.exec(link);
  if (!match || link.length > 1024) return;
  const [, owner, repo, type, path] = match;
  const base = "https://api.github.com/repos/" + owner + "/" + repo;
  if (type === "pull") {
    const number = /^([1-9]\d{0,9})(?:\/files|\.diff)?\/?$/.exec(path)?.[1];
    if (!number) return;
    return { url: base + "/pulls/" + number, accept: "application/vnd.github.diff", filename: "pull.diff" };
  }
  const [ref, ...parts] = path.split("/");
  if (!/^[\w][\w.-]*$/.test(ref) || !parts.every((part) => /^[\w][\w.-]*$/.test(part))) return;
  const filename = parts.join("/");
  if (!supportedFile(filename)) return;
  return { url: base + "/contents/" + filename + "?ref=" + ref, accept: "application/vnd.github.raw+json", filename };
}

const githubError = "Couldn’t read this public file or diff. Check the link or choose a local file.";
async function readGitHub(request, signal) {
  const response = await fetch(request.url, {
    headers: { Accept: request.accept },
    credentials: "omit",
    referrerPolicy: "no-referrer",
    cache: "no-store",
    redirect: "error",
    signal,
  });
  if (!response.ok || !response.body) return { error: githubError };
  if (Number(response.headers.get("content-length")) > LIMIT) return { error: tooLarge };
  const reader = response.body.getReader();
  const bytes = new Uint8Array(LIMIT);
  let length = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    if (length + value.byteLength > LIMIT) {
      await reader.cancel();
      return { error: tooLarge };
    }
    bytes.set(value, length);
    length += value.byteLength;
  }
  return { bytes: bytes.subarray(0, length) };
}

export function mountCodeReview(doc, download) {
  const get = (id) => doc.getElementById(id);
  const panel = get("code-review");
  function openLinkedReview() {
    if (doc.location.hash === "#code-review") panel.open = true;
  }
  openLinkedReview();
  doc.defaultView.addEventListener("hashchange", openLinkedReview);
  const form = get("code-form");
  const source = get("code-source");
  const file = get("code-file");
  const github = get("code-github");
  const permission = get("code-permission");
  const submit = get("code-button");
  const status = get("code-status");
  const results = get("code-results");
  const list = get("code-findings");
  const inputs = { paste: source, file, github };
  let method = "paste";
  let active;
  let proposal;

  function resetResults() {
    active?.abort();
    active = undefined;
    proposal = undefined;
    submit.disabled = false;
    results.hidden = true;
    list.replaceChildren();
    get("code-proposal").hidden = true;
    get("proposal-diff").replaceChildren();
    get("proposal-title").textContent = "";
    get("proposal-body").textContent = "";
    for (const input of results.querySelectorAll("input")) input.checked = false;
    status.textContent = "";
    status.classList.remove("error");
    for (const field of [source, file, github, permission]) field.removeAttribute("aria-invalid");
  }

  function clear() {
    for (const input of Object.values(inputs)) input.value = "";
    permission.checked = false;
    resetResults();
  }

  function invalid(field, message) {
    field.setAttribute("aria-invalid", "true");
    status.classList.add("error");
    status.textContent = message;
    field.focus();
  }

  function render(report, sql) {
    for (const { line, title, action } of report.findings) {
      const row = doc.createElement("li");
      if (line) {
        const label = doc.createElement("span");
        label.textContent = "Line " + line;
        row.append(label);
      }
      const heading = doc.createElement("strong");
      heading.textContent = title;
      const next = doc.createElement("p");
      next.textContent = action;
      row.append(heading, next);
      list.append(row);
    }
    get("code-checklist").hidden = sql;
    get("sql-checklist").hidden = !sql;
    proposal = report.proposal;
    if (proposal) {
      get("proposal-title").textContent = proposal.title;
      get("proposal-body").textContent = proposal.body;
      for (const line of proposal.patch.trimEnd().split("\n")) {
        const row = doc.createElement("span");
        if (line.startsWith("+") && !line.startsWith("+++")) row.className = "added";
        if (line.startsWith("-") && !line.startsWith("---")) row.className = "removed";
        row.textContent = line;
        get("proposal-diff").append(row);
      }
      get("code-proposal").hidden = false;
    }
    results.hidden = false;
    get("code-title").focus();
  }

  get("patch-download").addEventListener("click", () => {
    if (proposal) download("agent-ready.patch", proposal.patch, "text/plain");
  });
  get("pr-download").addEventListener("click", () => {
    if (!proposal) return;
    const body = "# " + proposal.title + "\n\n" + proposal.body + "\n\n## Review before opening\n\n" +
      "- [ ] Verify the target path and diff against the current branch.\n" +
      "- [ ] Record staging results and rollback steps.\n" +
      "- [ ] Request owner approval before merging.\n";
    download("pull-request.md", body, "text/markdown");
  });

  form.addEventListener("input", resetResults);
  form.addEventListener("change", (event) => {
    if (event.target.name !== "method") return;
    clear();
    method = event.target.value;
    for (const [name, input] of Object.entries(inputs)) {
      get("method-" + name).hidden = input.disabled = method !== name;
    }
    submit.textContent = method === "github" ? "Fetch from GitHub" : "Review locally";
  });
  file.addEventListener("change", resetResults);
  get("code-clear").addEventListener("click", () => {
    clear();
    status.textContent = "Code and local findings cleared.";
  });
  doc.defaultView.addEventListener("pagehide", clear);
  source.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      form.requestSubmit();
    }
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    resetResults();
    const field = inputs[method];
    const request = method === "github" && githubRequest(github.value.trim());
    const selected = method === "file" && file.files[0];
    if (method === "github" && !request) return invalid(github, "Use a public github.com file or pull request link without query parameters. For a branch with slashes, use a commit permalink.");
    if (method === "file" && file.files.length !== 1) return invalid(file, "Choose one supported file.");
    if (method === "paste" && !source.value.trim()) return invalid(source, "Paste a snippet or choose File.");
    if (!permission.checked) return invalid(permission, "Confirm that you have permission to review this code.");
    const filename = request?.filename || selected?.name || "";
    let text = source.value;
    if (request || selected) {
      if (selected && !supportedFile(filename)) return invalid(file, textOnly);
      if (selected && selected.size > LIMIT) return invalid(file, tooLarge);
      const controller = active = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15000);
      submit.disabled = true;
      status.textContent = request ? "Reading public code from GitHub…" : "Reading on this device…";
      try {
        const result = request ? await readGitHub(request, controller.signal) : { bytes: await selected.arrayBuffer() };
        if (active !== controller) return;
        if (result.error) {
          clear();
          return invalid(field, result.error);
        }
        text = new TextDecoder("utf-8", { fatal: true }).decode(result.bytes);
      } catch {
        if (active !== controller) return;
        clear();
        return invalid(field, request ? githubError : textOnly);
      } finally {
        clearTimeout(timer);
      }
    }

    const report = inspectCode(text, filename);
    clear();
    if (report.error) return invalid(field, report.error);
    render(report, isMigration(text, filename));
  });
}
