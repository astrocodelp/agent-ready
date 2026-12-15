# Private code review over A2A

**Private transfers are disabled by default.** The public [Agent Card](../public/.well-known/agent-card.json) accepts text for checklists and public web pages. Keep source code, patches and repository credentials out of those requests. The browser’s local reviewer can inspect an excerpt on the device.

The private handler can review an approved set of inline files and return findings, a proposed patch and pull request text where a narrow correction is supported. It cannot open a pull request, run customer code, connect to a database or apply a migration. The offline exercise covers buyer approval, release verification, receipt issuance and the real receiving handler. A live agreement verifier, trusted signing service and marketplace delivery path still need to be provisioned.

Review the [draft seller confidentiality terms](seller-confidentiality.md) with the parties and counsel before any private rollout.

## What must happen before any transfer

1. An authenticated buyer selects the exact files and seller, removes secrets and approves a static review with proposed changes. Record permission for this task only. The buyer must have authority to share the source. Keep GitHub access tokens with the approved integration.
2. The gateway prepares the complete A2A request, including the final JSON-RPC ID and message ID. Freeze the UTF-8 bytes. For a GitHub pull request, verify the approved revision and diff again before sending. Stop if anything changed.
3. Use the SHA-256 digest of the agreed NDA bytes as the terms commitment. Commit the task as SHA-256 of a fresh random 32-byte salt followed by the exact request bytes. Keep the salt, request, identifying filenames, NDA text and response off chain. Use a new salt for each agreement.
4. The trusted gateway must verify the intended Sui chain, package and agreement type, full agreement object ID, authenticated buyer and expected seller, both acceptances, both commitments, expiry and absence of withdrawal. It must confirm successful, final, one-time consumption of the release for this task. If any check is missing, unclear or fails, stop before transmitting the files.
5. Only then may the gateway issue a short-lived signed receipt and deliver the exact approved request over TLS to the pinned seller endpoint. Disable redirects and automatic resubmission. Return the result only to the authenticated buyer. Treat the response as confidential because a patch includes source context.

The receiver trusts the gateway’s signature. It makes no chain query and cannot independently detect a later withdrawal. Use a dedicated signing key and apply one-time delivery controls across all gateway and receiver instances. The included replay check stores only a spent agreement ID and expiry in process memory. A restart or another instance has a different replay cache. Do not enable private traffic until the deployment enforces shared replay protection and a policy for revoked or expired releases.

An agreement records the parties’ commitments. It cannot prevent a recipient from copying information after disclosure. Review the seller’s retention, access and disclosure controls separately. Exclude request bodies, receipts, patches and replies from gateway, proxy, hosting and error logs.

## Exercise a synthetic release

Run `npm test -- src/review-gateway.test.ts` from the project root. The [operator example](../src/review-gateway.test.ts) creates temporary keys and an isolated claim ledger. It constructs a fictional migration, approves the preview, verifies a synthetic final release, then delivers the signed request directly to the receiving handler in memory. It also checks changed inputs, mismatched and withdrawn agreements, unavailable infrastructure, expiry and competing issuers.

The [offline gateway](../tools/review-gateway.mjs) has no HTTP listener, network client, command-line signer or key import for issuance. It generates a fresh Ed25519 key pair in process and binds the preview to the reserved address `https://agent-ready.invalid/api/a2a`. Never register these temporary keys with a deployed receiver.

1. Construct `createOfflineReviewGateway({ chainId, packageId, buyer, seller, ndaSha256, buyerConsentKey, ledgerPath, loadFinalizedRelease })` from trusted operator configuration. The buyer consent key is a separately enrolled Ed25519 **public** key. Identity enrollment and the mapping to the buyer’s Sui address are outside this exercise. Keep the claim ledger at an absolute path in a private local directory shared by all workers.
2. Call `gateway.prepare({ jobId, expiresAtMs, terms, files })` with a stable authenticated UUIDv4, exact NDA bytes and a list of `{ filename, mediaType, bytes }` values. Use UTF-8 Node buffers. The operator constructs a fixed A2A request, copies the selected contents and generates a new 32-byte salt. Only the public commitments, parties and expiry appear in `draft.offer`. The salt stays inside the draft. A process restart loses the draft.
3. After the buyer’s offer and seller’s acceptance, call `draft.forAgreement(agreementId)`. Show the buyer every field of `approval.preview`, including the exact terms, destination, seller, file contents, scope and deadline. Present source as inert text. Require explicit permission before signing the original UTF-8 preview string with the enrolled buyer key and before the buyer calls `review::release`. A changed selection needs a new offer and approval.
4. Call `approval.issue({ transactionDigest, consentSignature })` with the buyer’s release transaction digest and 64-byte preview signature. The operator verifies the signature and fetches independent release evidence through the injected adapter. It rechecks the supplied file buffers and terms before and after the read. A live gateway must also refresh the authorized repository revision. After verifying the commitments and deadline, the operator [claims the release](../tools/review-claims.mjs) before signing.
5. In the test only, pass `gateway.reviewPolicy` to an isolated instance of `createApp`. Deliver the returned `body` string unchanged and use `authorization` as the receipt header. The example never sends a network request. Keep the preview, signature, request and resulting patch out of logs.

### Trusted release adapter

The operator invokes `loadFinalizedRelease({ chainId, packageId, transactionDigest, agreementId })`. Only a trusted, authenticated reader may supply the response. A live reader would have to independently verify finality, chain identity, package provenance, transaction effects, event origin and the exact object version produced by that transaction. Never accept event JSON from the submitting client. The synthetic adapter returns the following normalized fields for a single release.

| Record | Required evidence |
| --- | --- |
| Transaction | Matching `chainId`, `digest` and buyer `sender`, a positive decimal `checkpoint` string, `finality` equal to `finalized` and `status` equal to `success` |
| Sole entry in `events` | Matching `packageId`, `transactionModule` equal to `review`, type `<packageId>::review::ReviewReleased`, buyer `sender`, matching `id.txDigest` and `parsedJson.agreement` |
| Post-release `agreement` | Matching `objectId` and `previousTransaction`, type `<packageId>::review::Agreement` and exact boolean fields `seller_accepted = true`, `released = true`, `withdrawn = false` |
| Both `events[0].parsedJson` and `agreement.fields` | Matching `buyer`, `seller`, `terms_hash` and `task_hash` as 32-byte integer arrays for the hashes, and `expires_at_ms` as a decimal string |

SQLite makes one atomic insert with separate uniqueness checks for the agreement, job and transaction. The ledger contains only hashes of those identifiers. Reusing the same job with another agreement fails. All workers must use the same intact database on a local filesystem with reliable locking. A claim stays spent after signing or delivery failure. Reconcile any uncertain outcome before authorizing a new job.

This local exercise uses synthetic finality evidence. A live setup still needs authenticated buyer and seller enrollment, a published and pinned contract, an independently verified chain reader, secure consent UI, managed signing keys, durable cross-host claims, receiver-wide replay protection, restricted delivery and deletion auditing. Keep transfers disabled while any control is missing.

## Receiver configuration

Configure these values only in a controlled receiver environment. The signing key stays with the gateway. A missing or malformed verification configuration disables private reviews.

| Environment variable | Required value |
| --- | --- |
| `AGENT_READY_REVIEW_PUBLIC_KEY` | Standard Base64 of the trusted Ed25519 public key in SPKI DER format |
| `AGENT_READY_REVIEW_CHAIN_ID` | Eight lowercase hex digits identifying the approved Sui chain |
| `AGENT_READY_REVIEW_SELLER` | Seller address written as `0x` followed by 64 lowercase hex digits |
| `AGENT_READY_NDA_SHA256` | SHA-256 of the approved NDA bytes as 64 lowercase hex digits without a prefix |

Use `POST /api/a2a` with `Content-Type: application/json`, `A2A-Version: 1.0` and the server-to-server header `X-Agent-Ready-Authorization`. A message flag, wallet address or repository grant alone grants no permission.

The header value has two unpadded Base64url segments separated by a period. Encode the UTF-8 claims JSON into the first segment. Sign the ASCII bytes of that segment with Ed25519. The second segment encodes the 64-byte signature. Use the following signed claims.

| Claim | Binding |
| --- | --- |
| `scope` | Exactly `agent-ready.review-and-propose.v1` |
| `chainId`, `agreementId` | Approved chain and the full Sui object ID for this release |
| `buyer`, `seller` | Distinct full Sui addresses. Use the same `0x` plus 64-digit form for the addresses and agreement ID |
| `ndaSha256` | The configured terms digest |
| `messageId` | Exact `params.message.messageId` string, up to 512 characters |
| `bodySha256` | SHA-256 of the exact HTTP body, as 64 lowercase hex digits. This unsalted value stays off chain |
| `issuedAtMs`, `expiresAtMs` | Integer Unix times in milliseconds. Issue at or before receipt, expire within five minutes of issuance and no later than the agreement expiry |

The handler checks the signature and policy before accepting a larger request. It checks the byte hash before parsing JSON or decoding files. Changes to whitespace, file order, the message or the JSON-RPC ID invalidate the signature binding. Never issue another ticket for a consumed agreement.

## Inline file format

Use A2A 1.0 `SendMessage`. The user message contains one plain text part followed by one to three files. The following example illustrates the message shape using a fictional SQL excerpt. It omits the required gateway receipt.

```json
{
  "jsonrpc": "2.0",
  "id": "request-42",
  "method": "SendMessage",
  "params": {
    "message": {
      "role": "ROLE_USER",
      "messageId": "review-42",
      "parts": [
        { "text": "Review this proposed migration." },
        { "filename": "index.sql", "mediaType": "application/sql", "raw": "Q1JFQVRFIElOREVYIGJ5X3NrdSBPTiBwcm9kdWN0cyAoc2t1KTsK" }
      ]
    },
    "configuration": { "acceptedOutputModes": ["text/plain", "application/json"], "returnImmediately": true }
  }
}
```

Each file must be canonical standard Base64 of at most 64 KiB of UTF-8 text. Use unique, simple filenames of up to 120 characters without directory paths. The combined decoded limit is 192 KiB. Requests without a receipt retain the public 8 KiB body limit. The reviewer rejects binary content and some common credential patterns. Remove sensitive information manually before approval.

| File extensions | Media type |
| --- | --- |
| `.js`, `.mjs`, `.jsx` | `text/javascript` |
| `.ts`, `.tsx` | `text/typescript` |
| `.py`, `.java`, `.go`, `.rs` | `text/x-python`, `text/x-java-source`, `text/x-go`, `text/x-rust` respectively |
| `.diff`, `.patch` | `text/x-diff` |
| `.sql` | `application/sql` or `text/x-sql` |
| `.json`, `.jsonld` | `application/json` or `application/ld+json` respectively |
| `.html`, `.htm`, `.txt` | `text/html` for HTML and `text/plain` for text |

The StellarFirm adapter uses `raw`, `filename` and `mediaType` for inline A2A 1.0 files. A GitHub pull request arrives as a file such as `pull-7.diff`. Optional `params.message.metadata["stellarfirm.github-grant.v1"]` contains `grantRef` and `repository`. This handler never dereferences the grant, fetches a URL or reads repository credentials. The reviewed adapter supports diffs but lacks a direct SQL file mode and the signed release header. A trusted gateway integration is required before marketplace dispatch. Direct SQL files are supported in the private receiver.

## Verify offline

From the project root with dependencies installed, run the following checks.

```sh
npm run typecheck
npm test -- src/review-gateway.test.ts src/readiness-agent-attachments.test.ts src/readiness-agent.test.ts src/code-review.test.ts
```

The [attachment tests](../src/readiness-agent-attachments.test.ts) generate an ephemeral Ed25519 key pair and use in-memory HTTP fixtures. They exercise a signed SQL change, a GitHub diff, unauthorized requests, body substitution, bad signatures, replay and file limits. They never use a real seller, chain, database or repository.

Inspect `result.message.parts[0].data.reports` for line-specific findings. A qualifying proposal includes `title`, `body` and a unified `patch`. The next part carries the text response. A GitHub diff is reviewed as additions only. Supply the complete affected file under a fresh authorization for a proposed edit. A database owner must review the migration and test the proposed change on staging before any production action.
