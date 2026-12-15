import { execFile } from "node:child_process";
import { createHash, generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createOfflineReviewGateway } from "../tools/review-gateway.mjs";
import { REVIEW_HEADER } from "./review-authorization.js";
import { createApp } from "./server.js";

// All identities, consent keys, source, chain data and ledger files here are disposable fixtures.
const sha = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");
const suiId = (digit: string) => "0x" + digit.repeat(64);
const buyerConsent = generateKeyPairSync("ed25519");
const pins = {
  chainId: "12345678", packageId: suiId("1"), buyer: suiId("2"), seller: suiId("3"),
  buyerConsentKey: buyerConsent.publicKey, ndaSha256: sha("Synthetic private review terms"),
};
const agreementId = suiId("4");
const transactionDigest = "B".repeat(44);
let directory: string;
let ledgerPath: string;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "review-gateway-"));
  ledgerPath = join(directory, "claims.db");
});
afterEach(() => {
  vi.useRealTimers();
  rmSync(directory, { recursive: true, force: true });
});

function request() {
  return {
    jobId: randomUUID(), expiresAtMs: Date.now() + 180_000,
    terms: Buffer.from("Synthetic private review terms"),
    files: [{
      filename: "products.sql", mediaType: "application/sql",
      bytes: Buffer.from("CREATE INDEX by_sku ON products (sku);\n"),
    }],
  };
}

function finalized(offer, agreement = agreementId, digest = transactionDigest) {
  return structuredClone({
    chainId: pins.chainId, sender: pins.buyer, digest, finality: "finalized", checkpoint: "17", status: "success",
    events: [{
      packageId: pins.packageId, transactionModule: "review", sender: pins.buyer,
      type: pins.packageId + "::review::ReviewReleased", id: { txDigest: digest, eventSeq: "0" },
      parsedJson: { ...offer, agreement },
    }],
    agreement: {
      objectId: agreement, previousTransaction: digest, type: pins.packageId + "::review::Agreement",
      fields: { ...offer, seller_accepted: true, withdrawn: false, released: true },
    },
  });
}

function fixture(data = request(), agreement = agreementId, digest = transactionDigest) {
  const loadFinalizedRelease = vi.fn();
  const gateway = createOfflineReviewGateway({ ...pins, ledgerPath, loadFinalizedRelease });
  const draft = gateway.prepare(data);
  const approval = draft.forAgreement(agreement);
  const tx = finalized(draft.offer, agreement, digest);
  loadFinalizedRelease.mockResolvedValue(tx);
  const consentSignature = sign(null, Buffer.from(approval.preview), buyerConsent.privateKey);
  const issue = () => approval.issue({ transactionDigest: digest, consentSignature });
  return { gateway, data, draft, approval, tx, loadFinalizedRelease, issue, consentSignature };
}

async function receive(reviewPolicy, { body, authorization }) {
  const outbound = vi.fn(async () => { throw Error("Unexpected request"); });
  const app = createApp({ reviewPolicy, nexus: null, fetcher: outbound });
  const request = Object.assign(Readable.from([Buffer.from(body)]), {
    method: "POST", url: "/api/a2a", socket: { remoteAddress: "fixture" },
    headers: { "content-type": "application/json", "a2a-version": "1.0", [REVIEW_HEADER]: authorization },
  });
  let status = 0, reply;
  await app(request, {
    setHeader() {},
    writeHead(code: number) { status = code; },
    end(text: string) { reply = JSON.parse(text); },
  });
  expect(outbound).not.toHaveBeenCalled();
  return { status, reply };
}

describe("offline Sui review release", () => {
  it("binds the private preview, final release and unmodified message to the real receiver", async () => {
    const data = request();
    data.expiresAtMs = Date.now() + 30_000;
    const f = fixture(data);
    const preview = JSON.parse(f.approval.preview);
    expect(preview).toMatchObject({
      seller: pins.seller, buyer: pins.buyer, agreementId, destination: "https://agent-ready.invalid/api/a2a",
      terms: data.terms.toString(), files: [{ filename: "products.sql", source: data.files[0].bytes.toString() }],
    });
    expect(Object.keys(f.draft.offer).sort()).toEqual(["buyer", "expires_at_ms", "seller", "task_hash", "terms_hash"]);
    expect(f.draft.offer.task_hash).toHaveLength(32);
    expect(f.gateway.prepare(data).offer.task_hash).not.toEqual(f.draft.offer.task_hash);
    expect(Buffer.from(f.draft.offer.terms_hash).toString("hex")).toBe(pins.ndaSha256);
    const dispatch = await f.issue();
    expect(sha(dispatch.body)).toBe(preview.bodySha256);
    expect(f.loadFinalizedRelease).toHaveBeenCalledWith({
      chainId: pins.chainId, packageId: pins.packageId, agreementId, transactionDigest,
    });
    const claims = JSON.parse(Buffer.from(dispatch.authorization.split(".")[0], "base64url").toString());
    expect(claims).toMatchObject({ messageId: data.jobId, agreementId, expiresAtMs: data.expiresAtMs });
    expect(Object.keys(dispatch).sort()).toEqual(["authorization", "body"]);
    expect(JSON.stringify(dispatch)).not.toMatch(/Synthetic private review terms|salt|privateKey/);
    const { status, reply } = await receive(f.gateway.reviewPolicy, dispatch);
    expect(status).toBe(200);
    expect(reply.result.message.parts[0].data.reports[0].proposal.patch).toContain("CREATE INDEX IF NOT EXISTS");
    expect((await receive(f.gateway.reviewPolicy, { ...dispatch, body: dispatch.body + " " })).status).toBe(403);
    const ledger = readFileSync(ledgerPath).toString("latin1");
    expect(ledger).not.toContain(data.jobId);
    expect(ledger).not.toMatch(/products.sql|by_sku|Synthetic private review terms/);
  });

  it("aborts if approved inputs change before or during chain verification", async () => {
    const before = fixture();
    before.data.files[0].bytes.fill(0);
    await expect(before.issue()).rejects.toThrow("selection changed");
    expect(before.loadFinalizedRelease).not.toHaveBeenCalled();
    const during = fixture();
    during.loadFinalizedRelease.mockImplementationOnce(() => {
      during.data.terms = Buffer.from("New terms");
      return during.tx;
    });
    await expect(during.issue()).rejects.toThrow("selection changed");
    const unsuitable = request();
    unsuitable.files[0].bytes = Buffer.from('api_key = "private-example"');
    await expect(fixture(unsuitable).issue()).rejects.toThrow("file failed");
  });

  it("requires the correct buyer's approval of this exact preview", async () => {
    const f = fixture();
    const key = generateKeyPairSync("ed25519");
    for (const consentSignature of [
      sign(null, Buffer.from(f.approval.preview), key.privateKey),
      sign(null, Buffer.from(f.approval.preview + " "), buyerConsent.privateKey),
      fixture().consentSignature, Buffer.alloc(0),
    ]) await expect(f.approval.issue({ transactionDigest, consentSignature })).rejects.toThrow("approval");
    expect(f.loadFinalizedRelease).not.toHaveBeenCalled();
    expect(() => f.gateway.prepare({ ...request(), terms: Buffer.from("Changed terms") })).toThrow("terms");
    expect(() => f.gateway.prepare({ ...request(), expiresAtMs: 1 })).toThrow("closed");
    const other = f.draft.forAgreement(suiId("5"));
    await expect(other.issue({ transactionDigest, consentSignature: f.consentSignature })).rejects.toThrow("approval");
  });

  it("rejects unfinalized, mismatched, withdrawn or ambiguous release data", async () => {
    const f = fixture();
    for (const change of [
      tx => { tx.status = "failed"; }, tx => { tx.finality = "pending"; }, tx => { tx.checkpoint = ""; },
      tx => { tx.chainId = "00000000"; }, tx => { tx.digest = "Z".repeat(44); }, tx => { tx.sender = pins.seller; },
      tx => { tx.events.push(tx.events[0]); }, tx => { tx.events[0].id.txDigest = "different"; },
      tx => { tx.events[0].packageId = suiId("5"); }, tx => { tx.events[0].transactionModule = "other"; },
      tx => { tx.events[0].type = "other::review::ReviewReleased"; }, tx => { tx.events[0].sender = pins.seller; },
      tx => { tx.events[0].parsedJson.agreement = suiId("5"); }, tx => { tx.events[0].parsedJson.buyer = pins.seller; },
      tx => { tx.events[0].parsedJson.task_hash = []; }, tx => { tx.events[0].parsedJson.terms_hash = []; },
      tx => { tx.agreement.fields.seller_accepted = false; }, tx => { tx.agreement.fields.withdrawn = true; },
      tx => { tx.agreement.fields.released = false; }, tx => { tx.agreement.fields.seller = pins.buyer; },
      tx => { tx.agreement.fields.expires_at_ms = "1"; }, tx => { tx.agreement.fields.task_hash = []; },
      tx => { tx.agreement.fields.terms_hash = []; }, tx => { tx.agreement.objectId = suiId("5"); },
      tx => { tx.agreement.type = "other::review::Agreement"; }, tx => { tx.agreement.previousTransaction = "wrong"; },
    ]) {
      const bad = structuredClone(f.tx);
      change(bad);
      f.loadFinalizedRelease.mockResolvedValueOnce(bad);
      await expect(f.issue()).rejects.toThrow("evidence");
    }
    f.loadFinalizedRelease.mockRejectedValueOnce(Error("Adapter unavailable"));
    await expect(f.issue()).rejects.toThrow("unavailable");
    await expect(f.issue()).resolves.toHaveProperty("authorization");
  });

  it("stops if the release expires while waiting for the adapter", async () => {
    vi.useFakeTimers();
    const f = fixture();
    f.loadFinalizedRelease.mockImplementationOnce(() => {
      vi.setSystemTime(f.data.expiresAtMs);
      return f.tx;
    });
    await expect(f.issue()).rejects.toThrow("closed");
  });

  it("rejects reused jobs even under new agreements and rejects reused agreements or transactions", async () => {
    const f = fixture();
    await f.issue();
    await expect(f.issue()).rejects.toThrow("claimed");
    await expect(fixture(f.data, suiId("5"), "C".repeat(44)).issue()).rejects.toThrow("claimed");
    await expect(fixture(request(), agreementId, "D".repeat(44)).issue()).rejects.toThrow("claimed");
    await expect(fixture(request(), suiId("6"), transactionDigest).issue()).rejects.toThrow("claimed");
    await expect(fixture(request(), suiId("5"), "C".repeat(44)).issue()).resolves.toHaveProperty("authorization");
  });

  it("fails closed if the ledger is unavailable", async () => {
    const f = fixture();
    rmSync(directory, { recursive: true, force: true });
    await expect(f.issue()).rejects.toThrow();
  });

  it("allows exactly one claim when separate Node processes race on the same ledger", async () => {
    // Child processes exercise only the ledger. Neither process has a signing key.
    const script = `
      import { claimRelease } from "./tools/review-claims.mjs";
      try {
        claimRelease(process.argv[1], {
          chainId: "12345678", packageId: "pin", jobId: "same-job",
          agreementId: "same-agreement", transactionDigest: "same-transaction"
        });
        console.log("claimed");
      } catch (error) {
        if (!error.message.includes("already claimed")) throw error;
        console.log("duplicate");
      }
    `;
    const race = await Promise.all([0, 1, 2].map(() =>
      promisify(execFile)(process.execPath, ["--input-type=module", "--eval", script, ledgerPath])));
    expect(race.map(result => result.stdout.trim()).sort()).toEqual(["claimed", "duplicate", "duplicate"]);
  });
});
