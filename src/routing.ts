import { isValidHostname } from "./hostname.ts";
import type { Provider } from "./store.ts";

export type Router = (domain: string) => Provider | undefined;

// Valid patterns: "example.com" (that domain only), "*.example.com" (subdomains
// only) and "*" (everything else). Returns the canonical form or null.
export function normalizeDomainPattern(text: string): string | null {
  const value = text.trim().toLowerCase();
  if (value === "*") return value;
  const domain = value.startsWith("*.") ? value.slice(2) : value;
  return domain.includes(".") && isValidHostname(domain) ? value : null;
}

// Most specific rule wins: exact domain, then the longest "*.suffix", then "*".
export function createRouter(providers: readonly Provider[]): Router {
  const exact = new Map<string, Provider>();
  const wildcards: Array<{ suffix: string; provider: Provider }> = [];
  let fallback: Provider | undefined;

  for (const provider of providers) {
    for (const pattern of provider.domains) {
      if (pattern === "*") fallback = provider;
      else if (pattern.startsWith("*.")) wildcards.push({ suffix: pattern.slice(1), provider });
      else exact.set(pattern, provider);
    }
  }
  wildcards.sort((a, b) => b.suffix.length - a.suffix.length);

  // The domain must already be lowercase (as produced by parseAddress).
  return (domain) =>
    exact.get(domain) ??
    wildcards.find((wildcard) => domain.endsWith(wildcard.suffix))?.provider ??
    fallback;
}

export type RouteResult = { ok: true; provider: Provider } | { ok: false; reason: string };

// Envelope sender and From header must lead to the same provider.
export function routeMessage(
  route: Router,
  envelopeDomain: string,
  fromDomain: string,
): RouteResult {
  const provider = route(envelopeDomain);
  if (provider === undefined) {
    return { ok: false, reason: "no provider for the envelope sender domain" };
  }
  const fromProvider = route(fromDomain);
  if (fromProvider === undefined) {
    return { ok: false, reason: "no provider for the From domain" };
  }
  if (fromProvider.id !== provider.id) {
    return { ok: false, reason: "envelope sender and From domain use different providers" };
  }
  return { ok: true, provider };
}
