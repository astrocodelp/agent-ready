/**
 * Links into StellarFirm. The publisher accepts `origin` as an HTTPS origin
 * or a clean `/.well-known/agent-card.json` address and prefills the domain
 * to verify. Set STELLARFIRM_URL to point at staging.
 */

export const STELLARFIRM_URL = "https://stellarfirm.ai";

const CAMPAIGN = {
  utm_source: "agent-ready",
  utm_medium: "tool",
  utm_campaign: "fireworks-buildathon",
};

function base(env: NodeJS.ProcessEnv = process.env): string {
  const value = env.STELLARFIRM_URL?.trim();
  if (value && /^https:\/\/[a-z0-9.-]+$/iu.test(value)) return value;
  return STELLARFIRM_URL;
}

export interface StellarFirmLinks {
  /** Verify the domain and list the A2A agent, WebMCP page or tool. */
  readonly list: string;
  /** Bring an agent's instructions and let StellarFirm host it (gets a card). */
  readonly import: string;
  /** Book StellarFirm to install the files and tools for you. */
  readonly setup: string;
  /** Browse what is already listed. */
  readonly marketplace: string;
}

export function stellarFirmLinks(
  origin: string,
  agentCardUrl: string | null,
  env: NodeJS.ProcessEnv = process.env,
): StellarFirmLinks {
  const root = base(env);
  const make = (path: string, extra: Record<string, string> = {}, hash = "") => {
    const url = new URL(path, root);
    for (const [key, value] of Object.entries({ ...extra, ...CAMPAIGN })) {
      url.searchParams.set(key, value);
    }
    url.hash = hash;
    return url.href;
  };
  return {
    list: make(
      "/app/public-assistants",
      { publish: "1", origin: agentCardUrl ?? origin },
      "external-teams",
    ),
    import: make("/app/import"),
    setup: make("/book-a-demo", { topic: "ai-readiness", site: origin }),
    marketplace: make("/marketplace"),
  };
}
