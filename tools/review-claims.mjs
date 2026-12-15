import { createHash } from "node:crypto";
import { isAbsolute } from "node:path";
import { DatabaseSync } from "node:sqlite";

const digest = (...parts) => createHash("sha256").update(JSON.stringify(parts)).digest("hex");

/** A single durable insert arbitrates all three keys across processes sharing this local file. */
export function claimRelease(path, { chainId, packageId, agreementId, jobId, transactionDigest }) {
  if (!isAbsolute(path)) throw new Error("An absolute path to the local claim ledger is required.");
  const db = new DatabaseSync(path);
  try {
    db.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA synchronous = FULL;
      CREATE TABLE IF NOT EXISTS review_claims (
        agreement TEXT PRIMARY KEY NOT NULL,
        job TEXT UNIQUE NOT NULL,
        release_tx TEXT UNIQUE NOT NULL
      ) WITHOUT ROWID;
    `);
    const result = db.prepare(`
      INSERT INTO review_claims (agreement, job, release_tx)
      VALUES (?, ?, ?) ON CONFLICT DO NOTHING
    `).run(
      digest("agreement", chainId, packageId, agreementId),
      digest("job", jobId),
      digest("transaction", chainId, transactionDigest),
    );
    if (result.changes !== 1) throw new Error("Agreement, job or release transaction already claimed.");
  } finally {
    db.close();
  }
}
