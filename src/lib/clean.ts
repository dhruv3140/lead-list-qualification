// Pure helpers: email checks, domain matching and name cleaning. No I/O, so they are easy to test.

export const PERSONAL_DOMAINS = new Set([
  "gmail.com", "googlemail.com", "yahoo.com", "ymail.com", "hotmail.com", "outlook.com",
  "live.com", "msn.com", "icloud.com", "me.com", "aol.com", "protonmail.com", "proton.me"
]);

export const EMAIL_RE = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*\.[A-Za-z]{2,}$/;

export function isValidEmail(email: string) {
  return email.length <= 254 && EMAIL_RE.test(email) && !email.includes("..");
}

const SECOND_LEVEL = new Set(["co", "com", "org", "net", "ac", "gov", "edu", "or", "ne", "go"]);
const LINK_HOSTS = new Set(["linktr.ee", "linkedin.com", "facebook.com", "instagram.com", "twitter.com", "x.com", "github.com", "sites.google.com", "wixsite.com", "carrd.co", "bio.link", "business.site"]);

/** "https://www.Acme.co.uk/x" -> "acme.co.uk" (host only, lower case, no www). */
export function hostOf(value: string) {
  let v = value.trim().toLowerCase();
  if (!v) return "";
  v = v.replace(/^[a-z]+:\/\//, "").replace(/^\/\//, "");
  const [hostPart] = v.split(/[/?#]/);
  return hostPart.replace(/^www\d*\./, "").replace(/:\d+$/, "").replace(/^[^@]*@/, "");
}

/** The brand label of a domain: "mail.acme.co.uk" -> "acme", "acme.io" -> "acme". */
export function brandLabel(host: string) {
  const parts = host.split(".").filter(Boolean);
  if (parts.length < 2) return parts[0] || "";
  let idx = parts.length - 2;
  if (parts.length >= 3 && parts[parts.length - 1].length === 2 && SECOND_LEVEL.has(parts[parts.length - 2])) idx = parts.length - 3;
  return parts[idx].replace(/[^a-z0-9]/g, "");
}

/** Company domain from a website. Link-hosting pages (linktr.ee/filtec) use their path name. */
export function companyDomain(website: string) {
  const host = hostOf(website);
  if (!host) return "";
  if (LINK_HOSTS.has(host)) {
    const path = website.trim().toLowerCase().replace(/^[a-z]+:\/\//, "").split(/[?#]/)[0].split("/").filter(Boolean)[1];
    if (path) return `${path.replace(/[^a-z0-9-]/g, "")}.link`;
    return "";
  }
  return host;
}

/** Same company if the brand labels match (different TLDs are fine) or one starts with the other. */
export function domainsMatch(emailDomain: string, companyDom: string) {
  if (!companyDom) return true; // nothing to compare against, so nothing proves a mismatch
  const a = brandLabel(emailDomain);
  const b = brandLabel(companyDom);
  if (!a || !b) return false;
  if (a === b) return true;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  return short.length >= 5 && long.startsWith(short);
}

export type PostCheck = "ok" | "personal_email" | "domain_mismatch";

export function postFitCheck(email: string, website: string): PostCheck {
  const domain = email.split("@")[1]?.toLowerCase() || "";
  const companyDom = companyDomain(website);
  if (PERSONAL_DOMAINS.has(domain)) {
    // Exception: the company really is the mailbox provider.
    return companyDom && hostOf(companyDom) === domain ? "ok" : "personal_email";
  }
  return domainsMatch(domain, companyDom) ? "ok" : "domain_mismatch";
}

const PREFIX_RE = /^(?:dr|prof|professor|mr|mrs|ms|miss|sir)\b\.?\s*/i;

/** Removes emoji and symbols, keeps letters, marks, digits, spaces, hyphens, apostrophes and dots. */
function stripSymbols(s: string) {
  return s.replace(/[^\p{L}\p{M}\p{N}\s'’.\-]/gu, "").replace(/\s+/g, " ").trim();
}

/** "Dr. Mary Ann" -> "Mary", "Jane Smith" -> "Jane Smith", "Jane 🚀" -> "Jane". */
export function cleanFirstName(input: string) {
  const original = input.trim();
  let s = original;
  let changed = false;
  for (;;) {
    const next = s.replace(PREFIX_RE, "");
    if (next === s || !next.trim()) break;
    s = next;
    changed = true;
  }
  const noSymbols = stripSymbols(s);
  if (noSymbols !== s.replace(/\s+/g, " ").trim()) changed = true;
  s = noSymbols.replace(/^[.\-']+|[.\-']+$/g, "").trim();
  const words = s.split(" ").filter(Boolean);
  if (changed && words.length > 1) return words[0];
  return s;
}

export function cleanLastName(input: string) {
  return stripSymbols(input).replace(/^[.\-']+|[.\-']+$/g, "").trim();
}

const SUFFIXES = [
  "pte\\.?\\s*ltd", "co\\.?,?\\s*ltd", "pvt\\.?\\s*ltd", "pvt", "ltd", "limited", "inc", "incorporated",
  "l\\.?l\\.?c", "l\\.?l\\.?p", "l\\.?p", "p\\.?l\\.?c", "corp", "corporation", "gmbh", "ag", "bv", "sa", "sarl", "co", "llc"
];
const SUFFIX_RE = new RegExp(`(?:[\\s,]+)(?:${SUFFIXES.join("|")})\\.?$`, "i");

function stripSuffixes(s: string) {
  let out = s.trim().replace(/[,\s]+$/, "");
  for (let i = 0; i < 4; i++) {
    const next = out.replace(SUFFIX_RE, "").replace(/[,\s]+$/, "");
    if (next === out) break;
    out = next;
  }
  return out;
}

/** "TFWW, Inc (TForce Worldwide)" -> "TForce Worldwide"; "Acme Inc" -> "Acme"; drops "- Powered by AI" taglines. */
export function cleanCompanyName(input: string) {
  let s = input.replace(/\s+/g, " ").trim();
  if (!s) return "";
  // Taglines after a spaced dash, pipe, bullet or colon are headlines, not the name.
  s = s.split(/\s+[-–—|•·:]\s+|\s*\|\s*/)[0].trim();
  let paren = "";
  const m = s.match(/\(([^)]*)\)/);
  if (m) {
    paren = m[1].trim();
    s = s.replace(/\([^)]*\)/g, " ").replace(/\s+/g, " ").trim();
  }
  let outer = stripSuffixes(s);
  if (paren) {
    const now = paren.match(/^(?:now|renamed|aka|a\.k\.a\.?)\s+(.+)$/i);
    if (now) outer = stripSuffixes(now[1]);
    else if (!/^(?:formerly|fka|f\.k\.a\.?|previously|ex)\b/i.test(paren) && (!outer || /^[A-Z0-9&]{2,6}$/.test(outer))) outer = stripSuffixes(paren);
  }
  return stripSymbols(outer).replace(/^[.\-,']+|[,]+$/g, "").trim() || input.trim();
}
