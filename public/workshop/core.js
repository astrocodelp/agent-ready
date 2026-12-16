// Workshop logic with no DOM access: example shops, customer search, developer kit, zip, mailto.

const enc = new TextEncoder();

/** Fictional shops, in the same shape /api/page returns. */
export const examples = {
  gift: {
    label: "Gift shop",
    query: "date gift boxes",
    page: {
      url: "https://palm-dune.example/",
      origin: "https://palm-dune.example",
      title: "Palm & Dune: date gift boxes in Dubai",
      offers: [
        { name: "Medjool gift box", description: "12 dates in a reusable tin.", price: "65", currency: "AED", url: "https://palm-dune.example/boxes/medjool", source: "json-ld" },
        { name: "Khalas gift box", description: "24 dates in a wooden case.", price: "90", currency: "AED", url: "https://palm-dune.example/boxes/khalas", source: "json-ld" },
        { name: "Saffron date hamper", description: "Dates, saffron and pistachio date gift boxes for hotels.", price: "180", currency: "AED", url: "https://palm-dune.example/hampers/saffron", source: "page-text" },
        { name: "Corporate gift box", description: "Custom date gift boxes for teams. Price on request.", price: null, currency: null, url: "https://palm-dune.example/corporate", source: "json-ld" },
        { name: "Date syrup", description: "Cold-pressed syrup, 250 ml.", price: "28", currency: "AED", url: null, source: "page-text" },
      ],
      signals: { jsonLd: true, llmsTxt: false, sitemap: true },
    },
  },
  bike: {
    label: "Bike repair",
    query: "wheel repairs",
    kind: "Service",
    page: {
      url: "https://fix-bay.example/",
      origin: "https://fix-bay.example",
      title: "Fix Bay: bike repairs in Abu Dhabi",
      offers: [
        { name: "Bike tune-up", description: "Gear adjustment and brake inspection.", price: "110", currency: "AED", url: "https://fix-bay.example/tune-up", source: "json-ld" },
        { name: "Wheel repair", description: "Spoke replacement and wheel alignment.", price: null, currency: null, url: "https://fix-bay.example/wheels", source: "json-ld" },
        { name: "Brake pad fitting", description: "Front or rear brake pads fitted while you wait.", price: "45", currency: "AED", url: null, source: "page-text" },
      ],
      signals: { jsonLd: true, llmsTxt: false, sitemap: false },
    },
  },
};

/** Old links used ?topic=catalog and ?topic=services. */
export const topicAlias = { catalog: "gift", services: "bike", gift: "gift", bike: "bike" };

export const isStructured = (offer) => offer.source === "json-ld" || offer.source === "microdata";
export const sourceLabel = (offer) => (isStructured(offer) ? "Structured data" : "Read from page text");
export const hostOf = (page) => new URL(page.url).hostname.replace(/^www\./, "");
export function priceLabel(offer) {
  if (!offer.price) return "No price";
  return offer.currency ? `${offer.currency} ${offer.price}` : offer.price;
}

// ---- customer search -------------------------------------------------------

const STOP = new Set("a an the for to of in on at and or with my me i we you your some any near best cheap cheapest under over below above from by is are do does can get find buy need want looking please thanks".split(" "));

export function stem(word) {
  let w = word.toLowerCase();
  if (w.length > 4 && w.endsWith("ies")) return w.slice(0, -3) + "y";
  if (w.length > 4 && /(?:x|ch|sh|ss|z)es$/.test(w)) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss")) w = w.slice(0, -1);
  if (w.length > 5 && w.endsWith("ing")) return w.slice(0, -3);
  if (w.length > 4 && w.endsWith("ed")) return w.slice(0, -2);
  return w;
}
export const tokens = (text) =>
  (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((t) => !STOP.has(t) && !/^\d+$/.test(t)).map(stem);

export const TEXT_ONLY_NOTE = "Text only \u2014 price may be misread";

/**
 * Split offers into what an agent would return and what it would miss.
 * Every meaningful word must appear in the offer's name or description (word forms are folded).
 * Matching offers are missed when they have no price or their links and prices sit behind scripts
 * (offer.scripted). Offers read only from page text are returned, with a note that the price may be misread.
 * Offers that don't match the query are only counted in `others`.
 */
export function searchOffers(query, offers) {
  const wanted = tokens(query);
  const returned = [];
  const missed = [];
  let others = 0;
  if (!wanted.length) return { returned, missed, others: 0, empty: true };
  for (const offer of offers) {
    const have = tokens(`${offer.name} ${offer.description ?? ""}`);
    const hit = wanted.every((w) => have.some((h) => h === w || (w.length >= 4 && (h.startsWith(w) || w.startsWith(h)) && h.length >= 4)));
    if (!hit) { others++; continue; }
    if (offer.scripted) {
      missed.push({ offer, reason: "Its link or price only appears after scripts run. An agent that doesn't run scripts won't see it." });
    } else if (!offer.price) {
      missed.push({ offer, reason: "It has no price, so an agent can't quote one." });
    } else if (isStructured(offer)) {
      returned.push({ offer, reason: `Found in structured data with a price (${priceLabel(offer)}).` });
    } else {
      returned.push({ offer, reason: `Found in the page text with a price (${priceLabel(offer)}).`, note: TEXT_ONLY_NOTE });
    }
  }
  return { returned, missed, others, empty: false };
}

// ---- developer kit ---------------------------------------------------------

export function jsonLdFor(page, kind = "Product") {
  const graph = [{ "@type": "Organization", name: page.title.split(/[:|·–-]/)[0].trim() || hostOf(page), url: page.origin }];
  for (const offer of page.offers) {
    const entry = { "@type": kind, name: offer.name };
    if (offer.description) entry.description = offer.description;
    const deal = { "@type": "Offer" };
    if (offer.price) { deal.price = offer.price; if (offer.currency) deal.priceCurrency = offer.currency; }
    if (offer.url) deal.url = offer.url;
    if (Object.keys(deal).length > 1) { deal.availability = "https://schema.org/InStock"; entry.offers = deal; }
    if (offer.url) entry.url = offer.url;
    graph.push(entry);
  }
  const body = JSON.stringify({ "@context": "https://schema.org", "@graph": graph }, null, 2);
  return `<script type="application/ld+json">\n${body}\n</script>`;
}

export function llmsFor(page) {
  const name = page.title.split(/[:|·–-]/)[0].trim() || hostOf(page);
  const lines = [`# ${name}`, "", `> ${page.title}`, "", "## Offers", ""];
  for (const offer of page.offers) {
    const bits = [offer.description, offer.price ? `Price: ${priceLabel(offer)}.` : ""].filter(Boolean).join(" ");
    lines.push(`- [${offer.name}](${offer.url ?? page.url})${bits ? ": " + bits : ""}`);
  }
  return lines.join("\n") + "\n";
}

export function makeKit(page, kind = "Product") {
  const host = hostOf(page);
  const jsonld = jsonLdFor(page, kind);
  const llms = llmsFor(page);
  const readme = [
    `Agent Ready developer kit for ${host}`,
    "",
    "1. product-jsonld.html: paste the script tag into the <head> of the page that lists these offers.",
    "   Keep the prices and links in step with what the page shows.",
    "2. llms.txt: publish it at /llms.txt on the site root.",
    "",
    "Check the result with Google's Rich Results Test, then run the workshop again.",
    "",
  ].join("\n");
  return { host, jsonld, llms, readme, files: { "README.txt": readme, "product-jsonld.html": jsonld + "\n", "llms.txt": llms } };
}

// ---- zip (STORE, no compression) ------------------------------------------

const crcTable = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
export function crc32(bytes) {
  let c = 0xffffffff;
  for (const b of bytes) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** files: { "name.txt": "text" }. Returns a Uint8Array holding a valid zip. */
export function makeZip(files) {
  const parts = [];
  const central = [];
  let offset = 0;
  const now = new Date();
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  for (const [name, text] of Object.entries(files)) {
    const nameBytes = enc.encode(name);
    const data = enc.encode(text);
    const crc = crc32(data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true); // UTF-8 names
    local.setUint16(8, 0, true); // STORE
    local.setUint16(10, time, true);
    local.setUint16(12, date, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, data.length, true);
    local.setUint32(22, data.length, true);
    local.setUint16(26, nameBytes.length, true);
    parts.push(new Uint8Array(local.buffer), nameBytes, data);
    const entry = new DataView(new ArrayBuffer(46));
    entry.setUint32(0, 0x02014b50, true);
    entry.setUint16(4, 20, true);
    entry.setUint16(6, 20, true);
    entry.setUint16(8, 0x0800, true);
    entry.setUint16(12, time, true);
    entry.setUint16(14, date, true);
    entry.setUint32(16, crc, true);
    entry.setUint32(20, data.length, true);
    entry.setUint32(24, data.length, true);
    entry.setUint16(28, nameBytes.length, true);
    entry.setUint32(42, offset, true);
    central.push(new Uint8Array(entry.buffer), nameBytes);
    offset += 30 + nameBytes.length + data.length;
  }
  const centralSize = central.reduce((n, p) => n + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, Object.keys(files).length, true);
  end.setUint16(10, Object.keys(files).length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of all) { out.set(p, at); at += p.length; }
  return out;
}

// ---- email -----------------------------------------------------------------

export const validEmail = (value) => /^[^\s@,;?&<>]+@[^\s@,;?&<>]+\.[^\s@,;?&<>]{2,}$/.test(value.trim());
// Mail clients and browsers refuse very long mailto links, so the whole encoded href stays under this.
export const MAILTO_LIMIT = 1900;
export const kitFileName = (host) => `agent-ready-fixes-${host}.zip`;

export function makeMailto(email, kit) {
  const code = `${kit.jsonld}\n\n/llms.txt\n${kit.llms}`;
  const subject = `Make ${kit.host} easier for AI shoppers to read`;
  const href = (snippet) => {
    const body = [
      "Hi,",
      "",
      `An AI shopping assistant can't fully read the products and services on ${kit.host}. Could you add this code? It is a starting point: check the prices and links first.`,
      "",
      snippet,
      "",
      "The full kit (a zip) is attached.",
    ].join("\r\n");
    return `mailto:${email.trim()}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  };
  if (href(code).length <= MAILTO_LIMIT) return href(code);
  const note = `…\n\nFull code is in the attached download (${kitFileName(kit.host)}).`;
  const make = (length) => {
    let cut = code.slice(0, length).trimEnd();
    if (/[\ud800-\udbff]$/.test(cut)) cut = cut.slice(0, -1); // never split a surrogate pair
    return cut + "\n" + note;
  };
  let low = 0, high = code.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (href(make(mid)).length <= MAILTO_LIMIT) low = mid; else high = mid - 1;
  }
  return href(make(low));
}
