import { isValidHostname } from "./hostname.ts";

export interface Address {
  local: string; // lowercase
  domain: string; // lowercase
}

// Plain dot-atom local parts only: no quoted strings, and no "*" so that
// an address can never be confused with a wildcard pattern.
const LOCAL = /^[a-z0-9!#$%&'+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'+/=?^_`{|}~-]+)*$/;
const DISPLAY_FORBIDDEN = /[()[\]\\,;:@"<>]/;

// A domain used in addresses and patterns must have at least one dot,
// so patterns can never cover a whole top-level domain.
function isValidDomain(domain: string): boolean {
  return domain.includes(".") && isValidHostname(domain);
}

export function parseAddress(text: string): Address | null {
  const at = text.indexOf("@");
  if (at === -1 || at !== text.lastIndexOf("@")) return null;
  const local = text.slice(0, at).toLowerCase();
  const domain = text.slice(at + 1).toLowerCase();
  if (local.length === 0 || local.length > 64 || !LOCAL.test(local)) return null;
  if (domain.length > 190 || !isValidDomain(domain)) return null;
  return { local, domain };
}

// Accepts "addr", "<addr>" and "Display Name <addr>" (display name plain or quoted).
// Everything else (comments, groups, lists) is rejected on purpose.
export function parseMailbox(value: string): Address | null {
  const text = value.trim();
  if (!text.includes("<") && !text.includes(">")) return parseAddress(text);

  let rest: string;
  if (text.startsWith('"')) {
    const end = endOfQuotedString(text);
    if (end === -1) return null;
    rest = text.slice(end + 1).trim();
  } else {
    const start = text.indexOf("<");
    if (start === -1 || DISPLAY_FORBIDDEN.test(text.slice(0, start))) return null;
    rest = text.slice(start);
  }
  if (!rest.startsWith("<") || !rest.endsWith(">")) return null;
  return parseAddress(rest.slice(1, -1));
}

function endOfQuotedString(text: string): number {
  for (let i = 1; i < text.length; i++) {
    if (text[i] === "\\") i++;
    else if (text[i] === '"') return i;
  }
  return -1;
}

// Validates a sender/recipient pattern and returns it in canonical form, or null.
// Allowed: "user@domain", "*@domain" and "*@*.domain" (subdomains only).
export function normalizePattern(text: string): string | null {
  const value = text.trim().toLowerCase();
  if (value.startsWith("*@*.")) return isValidDomain(value.slice(4)) ? value : null;
  if (value.startsWith("*@")) return isValidDomain(value.slice(2)) ? value : null;
  const address = parseAddress(value);
  return address === null ? null : `${address.local}@${address.domain}`;
}

// Patterns must come from normalizePattern.
export function matchesPattern(pattern: string, address: Address): boolean {
  if (pattern.startsWith("*@*.")) return address.domain.endsWith(pattern.slice(3));
  if (pattern.startsWith("*@")) return address.domain === pattern.slice(2);
  return `${address.local}@${address.domain}` === pattern;
}

export function matchesAny(patterns: readonly string[], address: Address): boolean {
  return patterns.some((pattern) => matchesPattern(pattern, address));
}
