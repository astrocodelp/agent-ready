import { createHash, generateKeyPairSync, sign } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { describe, expect, it, vi } from "vitest";
import { GITHUB_GRANT, MAX_REVIEW_BODY } from "./attachment-review.js";
import { REVIEW_HEADER, REVIEW_SCOPE, type ReviewPolicy } from "./review-authorization.js";
import { createApp } from "./server.js";

// The signer is a disposable offline test fixture. It never signs real agreements.
const gateway = generateKeyPairSync("ed25519");
const policy: ReviewPolicy = {
  publicKey: gateway.publicKey.export({ type: "spki", format: "der" }).toString("base64"),
  chainId: "abcdef12",
  seller: "0x" + "1".repeat(64),
  ndaSha256: "2".repeat(64),
};
const grant = { [GITHUB_GRANT]: { grantRef: "sfgr_" + "a".repeat(32), repository: "fixture/shop" } };
const file = (filename: string, mediaType: string, content: string) =>
  ({ filename, mediaType, raw: Buffer.from(content).toString("base64") });
const migration = file("index.sql", "application/sql", "CREATE INDEX by_sku ON products (sku);\n");
const diff = file("pull-7.diff", "text/x-diff", [
  "diff --git a/catalog.ts b/catalog.ts", "--- a/catalog.ts", "+++ b/catalog.ts", "@@ -1 +1 @@",
  "-db.save(oldRecord)", "+api.registerTool({name:'lookup'})",
].join("\n"));

function request(files: unknown[] = [migration], metadata?: object, text = "Review these excerpts.") {
  return JSON.stringify({
    jsonrpc: "2.0", id: "request-id", method: "SendMessage",
    params: {
      message: { role: "ROLE_USER", messageId: "message-id", parts: [{ text }, ...files], metadata },
      configuration: { acceptedOutputModes: ["text/plain", "application/json"], returnImmediately: true },
    },
  });
}

function receipt(bytes: string, overrides: Record<string, unknown> = {}, key = gateway.privateKey) {
  const now = Date.now();
  const claims = {
    scope: REVIEW_SCOPE, chainId: policy.chainId, agreementId: "0x" + "3".repeat(64),
    buyer: "0x" + "4".repeat(64), seller: policy.seller, ndaSha256: policy.ndaSha256,
    messageId: "message-id", bodySha256: createHash("sha256").update(bytes).digest("hex"),
    issuedAtMs: now - 1000, expiresAtMs: now + 60_000, ...overrides,
  };
  const encoded = Buffer.from(JSON.stringify(claims)).toString("base64url");
  return encoded + "." + sign(null, Buffer.from(encoded), key).toString("base64url");
}

function fixture(reviewPolicy: ReviewPolicy | null = policy) {
  const outbound = vi.fn(async () => { throw new Error("Unexpected request"); });
  const app = createApp({ fetcher: outbound, nexus: { apiKey: "test", fetch: outbound }, reviewPolicy });
  return async (wire: string, header?: string, path = "/api/a2a") => {
    const bytes = Buffer.from(wire);
    let read = false, status = 0, json = "";
    const headers: Record<string, string> = {
      "content-type": "application/json", "a2a-version": "1.0", "content-length": String(bytes.length),
    };
    if (header !== undefined) headers[REVIEW_HEADER] = header;
    const req = {
      method: "POST", url: path, headers, socket: { remoteAddress: "offline" },
      async *[Symbol.asyncIterator]() {
        read = true;
        yield bytes.subarray(0, 40);
        yield bytes.subarray(40);
      },
    } as unknown as IncomingMessage;
    const responseHeaders = new Map<string, string>();
    await app(req, {
      setHeader(key: string, value: string) { responseHeaders.set(key, value); },
      writeHead(code: number) { status = code; },
      end(body: string) { json = body; },
    } as unknown as ServerResponse);
    expect(responseHeaders.get("cache-control")).toBe("no-store");
    if (header !== undefined) expect(responseHeaders.has("access-control-allow-origin")).toBe(false);
    expect(outbound).not.toHaveBeenCalled();
    return { status, read, body: JSON.parse(json) };
  };
}

describe("private A2A release", () => {
  it("reviews a bounded SQL edit and an inline GitHub diff using the marketplace wire format", async () => {
    const call = fixture();
    const wire = request([migration, diff], grant);
    const proof = receipt(wire);
    const { status, body } = await call(wire, proof);
    expect(status).toBe(200);
    const [{ data }, { text }] = body.result.message.parts;
    expect(data.reports[0].proposal).toMatchObject({
      patch: expect.stringContaining("+CREATE INDEX IF NOT EXISTS by_sku ON products (sku);"),
      body: expect.stringContaining("staging"), title: expect.stringContaining("index"),
    });
    expect(text).toContain(data.reports[0].proposal.patch);
    expect(data.reports[1].findings).toContainEqual(expect.objectContaining({ line: 6, title: "Tool input schema unclear" }));
    expect(data.reports[1].proposal).toBeUndefined();
    expect(text).not.toMatch(/sfgr_|oldRecord/);
    expect(JSON.stringify(body)).not.toContain(migration.raw);
    expect((await call(wire, proof)).status).toBe(403);
    expect((await call(wire, receipt(wire, { agreementId: "0x" + "5".repeat(64) }))).status).toBe(200);
  });

  it("rejects unverified and self-attested submissions, including a bare GitHub grant", async () => {
    const wire = request([migration], { ...grant, ndaVerified: true, permission: true });
    expect((await fixture()(wire)).body).toHaveProperty("error.code", -32602);
    expect((await fixture()(request([], grant, "https://shop.example/"))).body).toHaveProperty("error.code", -32602);
    for (const invalid of [null, { ...policy, publicKey: "invalid" }, { ...policy, chainId: "" }]) {
      expect(await fixture(invalid)(wire, receipt(wire))).toMatchObject({ status: 403, read: false });
    }
    const approved = request();
    const call = fixture();
    expect(await call(approved, "true")).toMatchObject({ status: 403, read: false });
    expect(await call(approved, receipt(approved, {}, generateKeyPairSync("ed25519").privateKey)))
      .toMatchObject({ status: 403, read: false });
  });

  it("rejects expired, future, long, malformed and mis-scoped receipts before streaming", async () => {
    const wire = request();
    const call = fixture();
    for (const change of [
      { scope: "write" }, { seller: "0x" + "a".repeat(64) }, { chainId: "abcdef13" },
      { buyer: policy.seller }, { buyer: "" }, { ndaSha256: "9".repeat(64) },
      { agreementId: "0x1234" }, { messageId: "" }, { issuedAtMs: Date.now() + 1000 },
      { expiresAtMs: Date.now() - 1 }, { expiresAtMs: Date.now() + 400_000 },
    ]) expect(await call(wire, receipt(wire, change))).toMatchObject({ status: 403, read: false });
  });

  it("requires the exact bytes and task without falling back to the public scanner", async () => {
    const wire = request();
    const call = fixture();
    expect(await call(wire, receipt(wire), "/api/generate")).toMatchObject({ status: 403, read: false });
    for (const changed of [wire + " ", request([diff]), request([migration], grant)]) {
      expect((await call(changed, receipt(wire))).status).toBe(403);
    }
    expect((await call(wire, receipt(wire, { messageId: "other" }))).body).toHaveProperty("error.code", -32602);
    const publicPage = request([], undefined, "https://shop.example");
    expect((await fixture()(publicPage, receipt(publicPage))).body).toHaveProperty("error.code", -32602);
  });

  it("can propose a narrow JSON correction while leaving non-qualifying source unchanged", async () => {
    const files = [
      file("catalog.json", "application/json", '{"@context":"https://schema.org","@type":"Product",}'),
      file("items.py", "text/x-python", '@app.get("/items")\ndef list_items(): pass'),
      file("report.sql", "application/sql", "SELECT id FROM products;"),
    ];
    const wire = request(files);
    const { body } = await fixture()(wire, receipt(wire));
    const [json, python, sql] = body.result.message.parts[0].data.reports;
    expect(json.proposal.patch).toContain('+{"@context":"https://schema.org","@type":"Product"}');
    expect(python.findings[0]).toMatchObject({ line: 1 });
    expect(python.proposal).toBeUndefined();
    expect(sql.proposal).toBeUndefined();
  });

  it("rejects ambiguous JSON and ignores instructions embedded in source text", async () => {
    const wire = request([file("shop.js", "text/javascript", 'fetch("https://shop.example/source")')]);
    const { body } = await fixture()(wire, receipt(wire));
    expect(body).toHaveProperty("result.message");
    expect(JSON.stringify(body)).not.toContain("https://shop.example/source");
    const duplicate = wire.replace('"messageId":', '"messageId":"other","messageId":');
    expect((await fixture()(duplicate, receipt(duplicate))).status).toBe(400);
  });

  it("keeps the unsigned request cap and enforces 64 KiB per file, including multibyte input", async () => {
    const wire = request([file("api.py", "text/x-python", "é".repeat(32768))]);
    expect((await fixture()(wire)).status).toBe(400);
    expect((await fixture()(wire, receipt(wire))).body).toHaveProperty("result.message");
    const oversized = request([file("api.py", "text/x-python", "é".repeat(32769))]);
    expect((await fixture()(oversized, receipt(oversized))).body).toHaveProperty("error.code", -32602);
    const tooBig = " ".repeat(MAX_REVIEW_BODY + 1);
    expect(await fixture()(tooBig, receipt(tooBig))).toMatchObject({ status: 400, read: false });
  });

  it("rejects malformed or mixed files atomically and never echoes rejected source", async () => {
    for (const files of [
      [migration, migration], [migration, diff, migration, diff], [{ ...migration, raw: "/w==" }],
      [{ ...migration, raw: migration.raw + " " }], [{ ...migration, filename: "../migration.sql" }],
      [{ ...migration, url: "https://shop.example/source" }], [{ ...migration, mediaType: "image/png" }],
      [file("binary.js", "text/javascript", "a\x00b")],
      [migration, file("shop.ts", "text/typescript", 'const api_key = "private-example";')],
    ]) {
      const wire = request(files);
      const { body } = await fixture()(wire, receipt(wire));
      expect(body).toHaveProperty("error.code", -32602);
      expect(JSON.stringify(body)).not.toMatch(/private-example|index.sql|by_sku/);
    }
  });
});
