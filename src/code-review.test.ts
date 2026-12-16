import { describe, expect, it } from "vitest";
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
});
