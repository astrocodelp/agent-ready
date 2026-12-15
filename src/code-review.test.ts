import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { githubRequest, mountCodeReview } from "../public/code-review.js";
import { inspectCode } from "../public/review-core.js";

describe("local code evidence", () => {
  it("uses the original line numbers, flags ambiguous prices and never quotes source", () => {
    const source = [
      "<!-- <h1>comment</h1> -->",
      '<script type="application/ld+json">',
      '{"@context":"https://schema.org","@type":"Product","name":"Secret name","offers":[{"price":65}]}',
      "</script>",
      "// navigator.modelContext.registerTool({})",
      "api.registerTool({inputSchema:{}, annotations:{readOnlyHint:true}})",
      '<form toolname="Secret name">',
      "<h1>Secret name</h1>",
    ].join("\r\n");
    const { findings } = inspectCode(source);
    expect(findings).toMatchObject([
      { line: 2, title: "Price without a currency" },
      { line: 6, title: "Tool registration and read-only hint found" },
      { line: 7, title: "Form tool name found" },
      { line: 8, title: "Main heading found" },
    ]);
    expect(JSON.stringify(findings)).not.toContain("Secret name");
  });

  it.each([
    ['{"@context":"https://schema.org","@type":"Product"}', "JSON-LD structure found"],
    ['<script type="application/ld+json">{bad}</script>', "Check the JSON syntax"],
    ['<script type="application/ld+json">', "Unclosed JSON-LD script"],
    ["navigator.modelContext", "Browser tool context referenced"],
    ["ctx.registerTool({name:'lookup'})", "Tool input schema unclear"],
    ["ctx.registerTool({inputSchema:{}})", "Read-only intent unclear"],
    ["const x = 1", "No recognizable markers in this excerpt"],
  ])("returns an action for %s", (source, title) => {
    expect(inspectCode(source).findings[0]).toMatchObject({ title, action: expect.any(String) });
  });

  it("checks byte length, binary content and common credential patterns", () => {
    expect(inspectCode("é".repeat(32768)).error).toBeUndefined();
    expect(inspectCode("é".repeat(32769)).error).toContain("64 KiB");
    expect(inspectCode("a\x00b").error).toContain("UTF-8");
    expect(inspectCode('api_key = "private-example"').error).toContain("credential");
  });
});

const html = readFileSync("public/index.html", "utf8");

function setup() {
  const { window } = new JSDOM(html, { url: "https://test.example/" });
  const doc = window.document;
  const get = (id: string) => doc.getElementById(id);
  const download = vi.fn();
  mountCodeReview(doc, download);
  get("code-review").open = true;
  const form = get("code-form");
  const source = get("code-source");
  const file = get("code-file");
  const permission = get("code-permission");
  const select = (name: string) => doc.querySelector('input[value="' + name + '"]').click();
  const status = get("code-status");
  const results = get("code-results");
  const choose = (content: Uint8Array, name = "page.html", size = content.byteLength) => {
    select("file");
    const arrayBuffer = vi.fn(async () => content.buffer);
    Object.defineProperty(file, "files", { configurable: true, value: [{ name, size, arrayBuffer }] });
    file.dispatchEvent(new window.Event("change"));
    return arrayBuffer;
  };
  return { window, get, form, source, permission, status, results, choose, download, select };
}

describe("browser-only review", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("keeps all source out of forms, requests, storage, rendered markup and page history", () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const { window, get, form, source, permission, results, status } = setup();
    source.value = '<h1>secret123</h1><img src="https://example.test/secret123"><script>throw 1</script>';
    form.requestSubmit();
    expect(status.textContent).toContain("permission");
    expect(results.hidden).toBe(true);
    permission.checked = true;
    expect([...new window.FormData(form)]).toEqual([["method", "paste"]]);
    expect([...new window.FormData(get("scan-form"))]).toEqual([["url", ""]]);
    form.requestSubmit();
    expect(results.hidden).toBe(false);
    expect(results.textContent).toContain("Main heading found");
    expect(results.querySelector("script, img, h1")).toBeNull();
    expect(window.document.body.textContent).not.toContain("secret123");
    expect(source.value).toBe("");
    expect(permission.checked).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
    expect(window.sessionStorage.length + window.localStorage.length).toBe(0);
    expect(window.location.href).toBe("https://test.example/");

    const checkbox = results.querySelector("input");
    checkbox.click();
    get("code-clear").click();
    expect(checkbox.checked).toBe(false);
    expect(results.hidden).toBe(true);
    expect(get("code-findings").childElementCount).toBe(0);
    source.value = "private";
    window.dispatchEvent(new window.Event("pagehide"));
    expect(source.value).toBe("");
  });

  it("only reads a single permitted, correctly sized file on explicit submit", async () => {
    const { form, choose, permission, results, status } = setup();
    const text = new TextEncoder().encode("\n<h1>Product</h1>");
    const read = choose(text);
    expect(read).not.toHaveBeenCalled();
    form.requestSubmit();
    expect(read).not.toHaveBeenCalled();
    permission.checked = true;
    form.requestSubmit();
    await vi.waitFor(() => expect(results.hidden).toBe(false));
    expect(results.textContent).toContain("Line 2");
    expect(read).toHaveBeenCalledTimes(1);

    permission.checked = true;
    const oversized = choose(text, "file.tsx", 65537);
    form.requestSubmit();
    expect(oversized).not.toHaveBeenCalled();
    expect(status.textContent).toContain("64 KiB");
    const binary = choose(text, "private.zip");
    form.requestSubmit();
    expect(binary).not.toHaveBeenCalled();
    expect(status.textContent).toContain("UTF-8");
    choose(new Uint8Array([0xff]));
    form.requestSubmit();
    await vi.waitFor(() => expect(status.textContent).toContain("UTF-8"));
    expect(results.hidden).toBe(true);
  });

  it("ignores a pending file read if the user clears the form", async () => {
    const { get, form, choose, permission, results, status } = setup();
    choose(new TextEncoder().encode("<h1>Product</h1>"));
    permission.checked = true;
    form.requestSubmit();
    expect(get("code-button").disabled).toBe(true);
    get("code-clear").click();
    await Promise.resolve();
    expect(status.textContent).toContain("cleared");
    expect(get("code-button").disabled).toBe(false);
    expect(results.hidden).toBe(true);
  });
});

describe("bounded correction proposals", () => {
  const sql = "CREATE INDEX idx_price ON catalog.products (price);";

  it("limits PostgreSQL changes to one named, uncomplicated index", () => {
    const { proposal } = inspectCode(sql + "\n", "db/new.sql");
    expect(proposal.patch).toBe("--- a/db/new.sql\n+++ b/db/new.sql\n@@ -1,1 +1,1 @@\n-" + sql + "\n+CREATE INDEX IF NOT EXISTS idx_price ON catalog.products (price);\n");
    expect(proposal.body).toContain("Stop if they differ");
    for (const unsupported of [
      "CREATE UNIQUE INDEX idx ON products (id);",
      "CREATE INDEX IF NOT EXISTS idx ON products (id);",
      "CREATE INDEX idx ON products (id, name);",
      sql + " DROP TABLE products;",
      "BEGIN;\n" + sql + "\nCOMMIT;",
      "DELETE FROM products;",
    ]) {
      expect(inspectCode(unsupported, "migration.sql").proposal).toBeUndefined();
    }
    for (const filename of ["../path.sql", "db/../path.sql", "-a.sql", "untrusted.php", "/path.sql", ".git/config.sql"]) {
      expect(inspectCode(sql, filename).proposal).toBeUndefined();
    }
  });

  it("only proposes a comma fix after successfully parsing the repaired JSON-LD", () => {
    const source = '{\n  "@context": "https://schema.org",\n  "@type": "Product",\n}';
    const { proposal } = inspectCode(source, "schema.jsonld");
    expect(proposal.patch).toContain('-  "@type": "Product",\n+  "@type": "Product"\n');
    expect(proposal.patch).toContain("\\ No newline at end of file");
    expect(inspectCode(source.replace('Product"', "Product")).proposal).toBeUndefined();
    expect(inspectCode(source.replace("@type", "other")).proposal).toBeUndefined();
  });

  it("only changes an explicit quoted false value in a direct WebMCP registration", () => {
    const source = [
      "navigator.modelContext.registerTool({",
      '  name: "order",',
      '  inputSchema: {type:"object"},',
      '  annotations: { readOnlyHint: "false" },',
      "  execute: placeOrder,",
      "});",
    ].join("\n");
    const report = inspectCode(source, "client.ts");
    expect(report.findings[0]).toMatchObject({ line: 4, title: "Quoted false can behave as true" });
    expect(report.proposal.patch).toContain("+  annotations: { readOnlyHint: false },");
    expect(report.proposal.patch).not.toContain("readOnlyHint: true");
    for (const unsupported of [
      source.replace('"false"', '"true"'),
      source.replace('"false"', "false"),
      source.replace("annotations:", "properties:"),
      source.replace("navigator.modelContext", "other"),
      source + source,
      "/*\n" + source + "\n*/",
    ]) expect(inspectCode(unsupported, "client.js").proposal).toBeUndefined();
  });

  it("reviews added diff lines and refuses to patch partial context or removed code", () => {
    const patch = ["--- a/app.py", "+++ b/app.py", "@@ -1,1 +1,2 @@", "-db.commit()", '+@app.get("/products")', "+def lookup(): pass"].join("\n");
    const result = inspectCode(patch, "change.patch");
    expect(result.proposal).toBeUndefined();
    expect(result.findings).toMatchObject([{ title: "Added lines only" }, { line: 5, title: "Possible lookup entry point" }]);
    expect(inspectCode("+" + sql, "change.diff").findings.at(-1)).toMatchObject({ title: "Database change added" });
    expect(inspectCode("@mcp.tool()\ndef lookup():\n    db.commit()", "lookup.py").findings).toMatchObject([
      { line: 1, title: "Possible lookup entry point" }, { line: 3, title: "Check for side effects" },
    ]);
  });

  it("provides a text-only preview and downloads only upon request, then clears both", () => {
    const { get, form, source, permission, download } = setup();
    source.value = sql;
    permission.checked = true;
    form.requestSubmit();
    expect(get("proposal-diff").textContent).toContain("+CREATE INDEX IF NOT EXISTS");
    expect(get("sql-checklist").hidden).toBe(false);
    expect(download).not.toHaveBeenCalled();
    get("patch-download").click();
    get("pr-download").click();
    expect(download.mock.calls[0]).toEqual(["agent-ready.patch", expect.stringContaining(sql), "text/plain"]);
    expect(download.mock.calls[1]).toEqual(["pull-request.md", expect.stringContaining("Review before opening"), "text/markdown"]);
    get("code-clear").click();
    expect(get("proposal-diff").textContent).toBe("");
    get("patch-download").click();
    expect(download).toHaveBeenCalledTimes(2);
    source.value = '{"@context":"https://schema.org","@type":"Product","name":"<img src=x>",}';
    permission.checked = true;
    form.requestSubmit();
    expect(get("proposal-diff").querySelector("img")).toBeNull();
    expect(get("proposal-diff").textContent).toContain("<img src=x>");
  });
});

describe("public GitHub links", () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    "http://github.com/app/repo/pull/42", "https://github.com.evil.example/app/repo/pull/42",
    "https://secret@github.com/app/repo/pull/42", "https://github.com/app/repo/blob/main/key.js?token=secret",
    "https://github.com/app/repo/blob/main/../key.js", "https://github.com/app/repo/blob/main/%2e%2e/key.js",
    "https://github.com/app/repo/blob/main/.env", "https://github.com/app/repo/blob/main/private.zip",
    "https://github.com/app/repo/pull/1#private", "https://localhost/app/repo/blob/main/x.js",
  ])("rejects %s", (link) => {
    expect(githubRequest(link)).toBeUndefined();
  });

  it("requests only the public GitHub API, with explicit permission and no credentials", async () => {
    const fetch = vi.fn(async () => new Response("CREATE INDEX idx ON products (id);\n"));
    vi.stubGlobal("fetch", fetch);
    const { get, form, source, select, permission, results, status } = setup();
    source.value = "private local code";
    permission.checked = true;
    select("github");
    expect(source.value).toBe("");
    expect(permission.checked).toBe(false);
    get("code-github").value = "https://github.com/shop/catalog/blob/main/db/new.sql";
    form.requestSubmit();
    expect(status.textContent).toContain("permission");
    expect(fetch).not.toHaveBeenCalled();
    permission.checked = true;
    form.requestSubmit();
    await vi.waitFor(() => expect(results.hidden).toBe(false));
    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      "https://api.github.com/repos/shop/catalog/contents/db/new.sql?ref=main",
      expect.objectContaining({ headers: { Accept: "application/vnd.github.raw+json" }, credentials: "omit", redirect: "error", referrerPolicy: "no-referrer", cache: "no-store" }),
    );
    expect(get("proposal-diff").textContent).toContain("+++ b/db/new.sql");
    expect(get("code-github").value).toBe("");
    expect(githubRequest("https://github.com/shop/catalog/pull/42/files")).toMatchObject({
      url: "https://api.github.com/repos/shop/catalog/pulls/42", accept: "application/vnd.github.diff",
    });
  });

  it("stops oversized streamed responses and handles failure without exposing provider messages", async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(new Response("a".repeat(65537)))
      .mockResolvedValueOnce(new Response("private response", { status: 403 }));
    vi.stubGlobal("fetch", fetch);
    const { get, form, select, permission, status, results } = setup();
    select("github");
    for (const expected of ["64 KiB", "Couldn’t read"]) {
      get("code-github").value = "https://github.com/shop/catalog/pull/42";
      permission.checked = true;
      form.requestSubmit();
      await vi.waitFor(() => expect(status.textContent).toContain(expected));
      expect(results.hidden).toBe(true);
      expect(status.textContent).not.toContain("private response");
    }
  });
});
