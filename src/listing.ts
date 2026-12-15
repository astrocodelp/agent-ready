/** Public destinations. Set STELLARFIRM_URL to point at staging. */
export const STELLARFIRM_URL = "https://stellarfirm.ai";

function base(env: NodeJS.ProcessEnv = process.env): string {
  const value = env.STELLARFIRM_URL?.trim();
  if (value && /^https:\/\/[a-z0-9.-]+$/iu.test(value)) return value;
  return STELLARFIRM_URL;
}

export interface StellarFirmLinks {
  /** Public marketplace entry point for prospective publishers. */
  readonly list: string;
  /** Compatibility alias for the public marketplace. */
  readonly import: string;
  /** Book a demo with StellarFirm. */
  readonly setup: string;
  /** Browse what is already listed. */
  readonly marketplace: string;
}

/** Keep the scan arguments for existing callers without forwarding them to StellarFirm. */
export function stellarFirmLinks(
  _origin: string,
  _agentCardUrl: string | null,
  env: NodeJS.ProcessEnv = process.env,
): StellarFirmLinks {
  const root = base(env);
  const marketplace = new URL("/marketplace", root).href;
  return {
    list: marketplace,
    import: marketplace,
    setup: new URL("/book-a-demo", root).href,
    marketplace,
  };
}
