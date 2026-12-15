declare module "*buyer.js" {
  interface Request { fingerprint?: string; currency: string; limit: string; url: string; service: string }
  export function parseBuyer(text: string): Request | null;
  export function matchOffer(commerce: import("./commerce.js").CommerceReport, request: Request):
    { decision: "stop"; reason: string } |
    { decision: "review"; reason: string; offer: { name: string; description: string; currency: string; price: string; url: string; terms: string; termsHash: string | null; action: string; id: string } };
  export function compareOffers(saved: unknown, url: string, commerce: import("./commerce.js").CommerceReport | null): string[];
}
