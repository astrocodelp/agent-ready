# Confidential code review terms for the seller

**Draft for review by the buyer, seller and their counsel.** No agreement has been signed. Private delivery is disabled. Local code review needs no disclosure to a seller.

## Scope of the proposed undertaking

The seller is the identified operator responsible for the agent, its infrastructure and anyone it authorizes to work on the review. Before use, record the legal identities, authorized signers, signing addresses, recipient, task, permitted systems, deletion deadline, incident contact, applicable law, venue and any required exceptions in the final terms.

**Purpose.** The seller may process the exact files the buyer selects only to produce the requested static review, proposed patch and pull request text for that buyer. This permission grants no authority to open a public pull request, change a repository, execute code, run a migration or access a database.

**Non-disclosure.** The seller must keep source, filenames, diffs, schema details, prompts, reports and derived changes confidential. The seller must not disclose them to another customer, a third party or an unapproved person or system. The seller must not reuse them for training, evaluation, product analytics, demonstrations or other assignments. These obligations continue after the review ends, subject to the final agreed terms and applicable law.

**Handling.** Restrict access to the authorized task. Isolate processing, prevent outbound requests and exclude content from logs, traces, crash reports, caches and backups. Never put source, repository paths, names or plaintext terms on chain. Return the result only to the authenticated buyer. Treat a patch as confidential even if it includes only a few surrounding lines.

**Deletion and incidents.** Delete working copies after delivery or cancellation within the agreed deadline. Provide evidence of deletion to the buyer. Stop processing and notify the agreed contact promptly on any suspected unauthorized access. If disclosure is legally required, follow the applicable notice obligations and limit any disclosure to what is required.

## Decision before release

Both authorized signers must review the same final terms and task commitments. The buyer must separately approve the specific destination and exact files after seller acceptance. A different file, revision, recipient or term requires a new review. Either party can withdraw before release. Refuse delivery when any check is missing.

The [authorization prototype](code-review-authorization.md) tests digital acceptance and a one-time release with synthetic data. It cannot police a recipient after delivery or recall a copy. Verify the seller’s underlying controls and the legal agreement before enabling private work. If disclosure is unacceptable, keep the review local.

For general drafting background, see the [UK Intellectual Property Office’s guidance on non-disclosure agreements](https://www.gov.uk/government/publications/non-disclosure-agreements/non-disclosure-agreements). Obtain advice for the parties’ actual jurisdictions before using a final agreement.
