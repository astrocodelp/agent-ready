const escape = s => s.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

// Build the visible offer and JSON-LD from one owner-confirmed set of public fields.
export function offerHtml(page, values) {
  const base = new URL(page);
  const resolve = value => {
    const target = new URL(value, base);
    if (!value || target.protocol !== "https:" || target.origin !== base.origin || target.username || target.password ||
      target.href === base.href || target.pathname === "/" || target.href.length > 300 ||
      /[?#%@\\\s]|^\/\/|(?:^|\/)\.{1,2}(?:\/|$)|\d{8}|[a-z0-9]{32}/i.test(value) || target.href.includes("%"))
      throw Error("Use two public HTTPS paths on this site without logins, queries or fragments.");
    return target.href;
  };
  const clean = s => s.trim().replace(/\s+/gu, " ");
  const { action, id, price } = values;
  const [company, name, description] = [values.company, values.name, values.description].map(clean);
  if (!company || !name || !description || !/^[a-z0-9][a-z0-9_-]{0,63}$/i.test(id) ||
      [company, name, description].some(s => /[<>@\p{C}]|https?:|javascript:|(?:\d[\s()+.-]*){8}/iu.test(s)))
    throw Error("Use plain public text, a short service ID and no contact details or links in the description.");
  const url = resolve(values.url), terms = resolve(values.terms);
  if (terms === url) throw Error("Use a separate link for service terms.");
  const quote = action === "quote";
  const priceCurrency = (values.currency ?? "").toUpperCase();
  if (!quote && (!Intl.supportedValuesOf("currency").includes(priceCurrency) || !/^(?:0|[1-9]\d{0,8})(?:\.\d{1,2})?$/.test(price)))
    throw Error("Use a fixed price such as 180.00 and a three-letter currency such as AED.");
  const schema = {
    "@context": "https://schema.org", "@type": "Service", name, description,
    provider: { "@type": "Organization", name: company }, termsOfService: terms,
    offers: { "@type": "Offer", identifier: id, url, ...(!quote && { price, priceCurrency }) },
  };
  const label = quote ? "Request a quote" : (action === "book" ? "Book " : "Buy ") + name;
  return [
    "<!-- Review on staging. Reconcile any existing provider and service markup before release. -->",
    '<article data-offer-id="' + id + '">',
    '  <p>' + escape(company) + '</p>', '  <h2>' + escape(name) + '</h2>',
    '  <p>' + escape(description) + '</p>',
    '  <p>' + (quote ? "Price on request" : priceCurrency + " " + price) + '</p>',
    '  <a href="' + escape(terms) + '">Service terms</a>',
    '  <a href="' + escape(url) + '">' + escape(label) + '</a>', '</article>',
    '<script type="application/ld+json">', JSON.stringify(schema, null, 2).replaceAll("<", "\\u003c"), '</script>', '',
  ].join("\n");
}
