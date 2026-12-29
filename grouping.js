// Pure grouping rules, shared by the service worker and the popup.
export const DEFAULTS = { auto: true, mode: "host", exceptions: {} };

// Country-code registries that sell names one level down, such as example.com.tr or example.co.uk.
const SECOND_LEVEL = new Set(["ac", "co", "com", "edu", "gen", "go", "gov", "k12", "ne", "net", "or", "org", "web"]);
// Hosting suffixes where each subdomain belongs to a different owner.
const SHARED_SUFFIXES = new Set(["github.io", "gitlab.io", "vercel.app", "netlify.app", "pages.dev", "workers.dev", "web.app", "herokuapp.com", "blogspot.com"]);

const isPlainHost = (host) => /^[\d.]+$/.test(host) || host.startsWith("[") || !host.includes(".");

function hostOf(url) {
  let u;
  try { u = new URL(url); } catch { return null; }
  if (!/^https?:$/.test(u.protocol)) return null;
  return u.hostname.replace(/^www\./, "").replace(/\.$/, "") || null;
}

function suffixLength(parts) {
  const lastTwo = parts.slice(-2).join(".");
  if (SHARED_SUFFIXES.has(lastTwo)) return 2;
  return parts.at(-1).length === 2 && SECOND_LEVEL.has(parts.at(-2)) ? 2 : 1;
}

// mail.example.com -> example.com
export function domainOf(host) {
  if (isPlainHost(host)) return host;
  const parts = host.split(".");
  return parts.slice(-(suffixLength(parts) + 1)).join(".");
}

// Accepts what someone might type or paste: a URL, a host or a domain.
export function parseDomain(text) {
  const value = text.trim().replace(/^\*\./, "");
  if (!value) return null;
  const host = hostOf(/^[a-z][a-z\d+.-]*:\/\//i.test(value) ? value : `https://${value}`);
  return host && !isPlainHost(host) ? domainOf(host) : null;
}

// The host or domain a tab is grouped under; null for pages that are not websites.
export function keyFor(url, { mode, exceptions }) {
  const host = hostOf(url);
  if (!host) return null;
  const domain = domainOf(host);
  const rule = Object.hasOwn(exceptions, domain) ? exceptions[domain] : mode;
  return rule === "domain" ? domain : host;
}

// mail.example.com -> mail.example
export function shortTitle(key) {
  if (isPlainHost(key)) return key;
  const parts = key.split(".");
  return parts.slice(0, -suffixLength(parts)).join(".") || key;
}

// Short titles, except where two keys (example.com, example.org) would share one.
export function titlesFor(keys) {
  const count = new Map();
  for (const k of keys) count.set(shortTitle(k), (count.get(shortTitle(k)) ?? 0) + 1);
  return new Map(keys.map((k) => [k, count.get(shortTitle(k)) > 1 ? k : shortTitle(k)]));
}
