// Synthetic test harness only. No HTTP client, private-key import, environment lookup or CLI.
import { createHash, generateKeyPairSync, KeyObject, randomBytes, sign, verify } from "node:crypto";
import { MAX_REVIEW_BODY, reviewAttachments } from "../src/attachment-review.ts";
import { claimRelease } from "./review-claims.mjs";

const scope = "agent-ready.review-and-propose.v1";
const destination = "https://agent-ready.invalid/api/a2a";
const instruction = "Review only the attached files. Propose changes for human approval. Do not execute code or change any system.";
const id = value => typeof value === "string" && /^0x(?!0{64}$)[a-f0-9]{64}$/u.test(value);
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const vector = hex => Object.freeze([...Buffer.from(hex, "hex")]);
const commitment = (salt, bytes) => digest(Buffer.concat([salt, bytes]));

function check(condition, message = "Release evidence did not match the approved request.") {
  if (!condition) throw new Error(message);
}

function matchesVector(value, expected) {
  return Array.isArray(value) && value.length === 32 && expected.every((byte, index) => byte === value[index]);
}

// Accept only a trusted adapter's normalized, final transaction and its exact post-release object.
function checkRelease(tx, { chainId, packageId, transactionDigest, agreementId }, offer) {
  const module = packageId + "::review::";
  check(tx?.chainId === chainId && tx.digest === transactionDigest && tx.sender === offer.buyer &&
    tx.finality === "finalized" && tx.status === "success" && typeof tx.checkpoint === "string" &&
    /^[1-9][0-9]{0,19}$/u.test(tx.checkpoint));
  check(Array.isArray(tx.events) && tx.events.length === 1);
  const event = tx.events[0];
  const agreement = tx.agreement;
  check(event?.packageId === packageId && event.transactionModule === "review" &&
    event.type === module + "ReviewReleased" && event.sender === offer.buyer &&
    event.id?.txDigest === transactionDigest && event.parsedJson?.agreement === agreementId);
  check(agreement?.objectId === agreementId && agreement.previousTransaction === transactionDigest &&
    agreement.type === module + "Agreement" && agreement.fields?.seller_accepted === true &&
    agreement.fields.withdrawn === false && agreement.fields.released === true);
  for (const fields of [event.parsedJson, agreement.fields]) {
    check(fields.buyer === offer.buyer && fields.seller === offer.seller &&
      fields.expires_at_ms === offer.expires_at_ms && matchesVector(fields.terms_hash, offer.terms_hash) &&
      matchesVector(fields.task_hash, offer.task_hash));
  }
}

function decode(bytes, limit) {
  check(Buffer.isBuffer(bytes) && bytes.length > 0 && bytes.length <= limit, "Expected bounded UTF-8 bytes.");
  const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  check(text.trim() && !/[\p{Cc}\p{Cf}]/u.test(text.replace(/[\n\r\t]/gu, "")), "Invalid preview text.");
  return text;
}

/**
 * The operator supplies pins, a pre-enrolled buyer consent key and an independent chain reader.
 * The private gateway key is ephemeral and cannot be passed in or extracted from this API.
 */
export function createOfflineReviewGateway({
  chainId, packageId, seller, buyer, ndaSha256, buyerConsentKey, ledgerPath, loadFinalizedRelease,
}) {
  check(typeof chainId === "string" && /^[0-9a-f]{8}$/u.test(chainId) && id(packageId) && id(buyer) &&
    id(seller) && buyer !== seller && typeof ndaSha256 === "string" && /^[a-f0-9]{64}$/u.test(ndaSha256) &&
    buyerConsentKey instanceof KeyObject && buyerConsentKey.type === "public" &&
    buyerConsentKey.asymmetricKeyType === "ed25519" && typeof loadFinalizedRelease === "function",
  "Missing or invalid operator pins.");
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const reviewPolicy = Object.freeze({
    chainId, seller, ndaSha256, publicKey: publicKey.export({ type: "spki", format: "der" }).toString("base64"),
  });

  function prepare(selection) {
    const { jobId, expiresAtMs, terms, files } = selection;
    check(typeof jobId === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u.test(jobId),
      "Use the authenticated job's stable UUIDv4.");
    check(Number.isSafeInteger(expiresAtMs) && expiresAtMs > Date.now(), "The release window has closed.");
    const document = decode(terms, 256 * 1024);
    check(digest(document) === ndaSha256, "The NDA does not match the pinned terms.");
    check(Array.isArray(files) && files.length > 0 && files.length <= 3, "Select one to three files.");
    const excerpts = files.map(({ filename, mediaType, bytes }) => {
      check(typeof filename === "string" && filename.length <= 120 && typeof mediaType === "string" && mediaType.length <= 96);
      return { filename, mediaType, source: decode(bytes, 64 * 1024) };
    });
    const parts = [{ text: instruction }, ...excerpts.map(({ filename, mediaType, source }) =>
      ({ filename, mediaType, raw: Buffer.from(source).toString("base64") }))];
    // Construct one fixed message shape. Never sign an arbitrary envelope or free-form instruction.
    const body = JSON.stringify({
      jsonrpc: "2.0", id: jobId, method: "SendMessage",
      params: {
        message: { role: "ROLE_USER", messageId: jobId, parts },
        configuration: { acceptedOutputModes: ["text/plain", "application/json"], returnImmediately: true },
      },
    });
    const bytes = Buffer.from(body);
    check(bytes.length <= MAX_REVIEW_BODY);
    const salt = randomBytes(32);
    const taskHash = commitment(salt, bytes);
    const offer = Object.freeze({
      buyer, seller, expires_at_ms: String(expiresAtMs), terms_hash: vector(ndaSha256), task_hash: vector(taskHash),
    });

    function checkSelection() {
      // Recheck the fixture buffers after approval. A live adapter must also refresh the source revision.
      check(selection.jobId === jobId && selection.expiresAtMs === expiresAtMs &&
        Buffer.isBuffer(selection.terms) && selection.terms.equals(Buffer.from(document)) &&
        Array.isArray(selection.files) && selection.files.length === excerpts.length &&
        excerpts.every(({ filename, mediaType, source }, index) => {
          const current = selection.files[index];
          return current?.filename === filename && current.mediaType === mediaType &&
            Buffer.isBuffer(current.bytes) && current.bytes.equals(Buffer.from(source));
        }), "The approved selection changed. Prepare a new offer.");
    }

    function forAgreement(agreementId) {
      check(id(agreementId), "Invalid agreement ID.");
      const bodySha256 = digest(bytes);
      // This exact immutable string is displayed by the authenticated buyer UI and signed off chain.
      const preview = JSON.stringify({
        action: "approve-one-private-review.v1", scope, chainId, packageId, agreementId, jobId,
        buyer, seller, destination, expiresAtMs, instruction, ndaSha256, taskHash, bodySha256,
        terms: document, files: excerpts,
      });

      async function issue({ transactionDigest, consentSignature }) {
        check(typeof transactionDigest === "string" && /^[1-9A-HJ-NP-Za-km-z]{43,44}$/u.test(transactionDigest));
        check(Buffer.isBuffer(consentSignature) && consentSignature.length === 64 &&
          verify(null, Buffer.from(preview), buyerConsentKey, consentSignature), "Buyer preview approval failed.");
        checkSelection();
        check(Date.now() < expiresAtMs && commitment(salt, bytes) === taskHash && digest(document) === ndaSha256);
        const query = Object.freeze({ chainId, packageId, transactionDigest, agreementId });
        const tx = await loadFinalizedRelease(query);
        checkRelease(tx, query, offer);
        checkSelection();
        // The offline receiver's own content checks run before any receipt or delivery.
        check(reviewAttachments(parts, undefined), "A file failed the private review checks.");
        check(Date.now() < expiresAtMs, "The release window has closed.");
        claimRelease(ledgerPath, { ...query, jobId });
        // A failure after this point leaves the claim spent. Never retry signing automatically.
        const issuedAtMs = Date.now();
        check(issuedAtMs < expiresAtMs, "The release expired during the durable claim.");
        const claims = {
          scope, chainId, agreementId, buyer, seller, ndaSha256, messageId: jobId, bodySha256,
          issuedAtMs, expiresAtMs: Math.min(expiresAtMs, issuedAtMs + 60_000),
        };
        const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
        const signature = sign(null, Buffer.from(payload), privateKey).toString("base64url");
        return Object.freeze({ body, authorization: payload + "." + signature });
      }

      return Object.freeze({ preview, issue });
    }

    return Object.freeze({ offer, forAgreement });
  }

  return Object.freeze({ reviewPolicy, prepare });
}
