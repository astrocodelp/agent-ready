import { createHash, createPublicKey, verify } from "node:crypto";
import { strictJson } from "./core/card.js";

export const REVIEW_HEADER = "x-agent-ready-authorization";
export const REVIEW_SCOPE = "agent-ready.review-and-propose.v1";
const SUI_ID = /^0x[0-9a-f]{64}$/u;
const HASH = /^[0-9a-f]{64}$/u;
const MAX_AGE_MS = 300_000;

/** Only the verifying gateway holds a signing key. Never accept a key from the request. */
export interface ReviewPolicy {
  readonly publicKey: string;
  readonly chainId: string;
  readonly seller: string;
  readonly ndaSha256: string;
}

export function reviewPolicyFromEnv(): ReviewPolicy | null {
  const { AGENT_READY_REVIEW_PUBLIC_KEY: publicKey, AGENT_READY_REVIEW_CHAIN_ID: chainId,
    AGENT_READY_REVIEW_SELLER: seller, AGENT_READY_NDA_SHA256: ndaSha256 } = process.env;
  return publicKey && chainId && seller && ndaSha256 ? { publicKey, chainId, seller, ndaSha256 } : null;
}

function trustedKey(policy: ReviewPolicy | null) {
  if (!policy || !SUI_ID.test(policy.seller) || !HASH.test(policy.ndaSha256) ||
      !/^[0-9a-f]{8}$/u.test(policy.chainId)) return null;
  try {
    const der = Buffer.from(policy.publicKey, "base64");
    const key = createPublicKey({ key: der, format: "der", type: "spki" });
    return key.asymmetricKeyType === "ed25519" && der.toString("base64") === policy.publicKey ? key : null;
  } catch {
    return null;
  }
}

/** The gateway checks both parties' acceptance and consumes the on-chain release before signing.
 * The local replay guard is an additional per-process check, not a distributed spent-token store.
 */
export function createReviewGate(policy: ReviewPolicy | null) {
  const key = trustedKey(policy);
  const spent = new Map<string, number>();
  return (header: string | string[]) => {
    if (!key || !policy || typeof header !== "string" || header.length > 4096) return null;
    const [payload, signature, extra] = header.split(".");
    if (!payload || !signature || extra !== undefined) return null;
    try {
      const signed = Buffer.from(signature, "base64url");
      if (signed.length !== 64 || signed.toString("base64url") !== signature ||
          !verify(null, Buffer.from(payload), key, signed)) return null;
      const encoded = Buffer.from(payload, "base64url");
      if (encoded.toString("base64url") !== payload) return null;
      const claims = strictJson(new TextDecoder("utf-8", { fatal: true }).decode(encoded));
      if (!claims || typeof claims !== "object" || Array.isArray(claims)) return null;
      const { scope, chainId, agreementId, buyer, seller, ndaSha256, messageId, bodySha256, issuedAtMs, expiresAtMs } =
        claims as Record<string, unknown>;
      const now = Date.now();
      if (scope !== REVIEW_SCOPE || chainId !== policy.chainId || seller !== policy.seller ||
          ndaSha256 !== policy.ndaSha256 || typeof agreementId !== "string" || !SUI_ID.test(agreementId) ||
          typeof buyer !== "string" || !SUI_ID.test(buyer) || buyer === seller ||
          typeof messageId !== "string" || !messageId.trim() || messageId.length > 512 ||
          typeof bodySha256 !== "string" || !HASH.test(bodySha256) ||
          typeof issuedAtMs !== "number" || !Number.isSafeInteger(issuedAtMs) || issuedAtMs > now ||
          typeof expiresAtMs !== "number" || !Number.isSafeInteger(expiresAtMs) || expiresAtMs <= now ||
          expiresAtMs - issuedAtMs > MAX_AGE_MS) return null;

      // Check the exact wire bytes before JSON parsing, file decoding or review.
      return (bytes: Buffer) => {
        const received = Date.now();
        if (received >= expiresAtMs || createHash("sha256").update(bytes).digest("hex") !== bodySha256) return null;
        for (const [id, until] of spent) if (until <= received) spent.delete(id);
        if (spent.has(agreementId) || spent.size >= 10_000) return null;
        spent.set(agreementId, expiresAtMs);
        return messageId;
      };
    } catch {
      return null;
    }
  };
}
