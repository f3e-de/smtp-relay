import { test } from "node:test";
import assert from "node:assert/strict";
import { createRouter, normalizeDomainPattern, routeMessage } from "../src/routing.ts";
import type { Provider } from "../src/store.ts";

function provider(id: number, name: string, domains: string[]): Provider {
  return {
    id,
    name,
    host: "smtp.example.com",
    port: 587,
    tlsMode: "starttls",
    username: "u",
    secret: "s",
    dailyLimit: null,
    monthlyLimit: null,
    domains,
  };
}

test("the most specific rule wins", () => {
  const route = createRouter([
    provider(1, "wide", ["*.it25a.de"]),
    provider(2, "apps", ["*.apps.it25a.de"]),
    provider(3, "special", ["special.apps.it25a.de"]),
    provider(4, "plain", ["it25a.de"]),
    provider(5, "rest", ["*"]),
  ]);
  assert.equal(route("special.apps.it25a.de")?.name, "special");
  assert.equal(route("x.apps.it25a.de")?.name, "apps");
  assert.equal(route("y.it25a.de")?.name, "wide");
  assert.equal(route("it25a.de")?.name, "plain");
  assert.equal(route("evilit25a.de")?.name, "rest");
  assert.equal(route("example.org")?.name, "rest");
});

test("no match without a default", () => {
  const route = createRouter([provider(1, "brevo", ["it25a.de", "*.it25a.de"])]);
  assert.equal(route("it25a.de")?.name, "brevo");
  assert.equal(route("mail.it25a.de")?.name, "brevo");
  assert.equal(route("f3e.de"), undefined);
});

test("routeMessage requires the same provider for both domains", () => {
  const route = createRouter([
    provider(1, "brevo", ["it25a.de"]),
    provider(2, "other", ["f3e.de"]),
  ]);
  const same = routeMessage(route, "it25a.de", "it25a.de");
  assert.ok(same.ok);
  assert.equal(same.provider.name, "brevo");
  assert.equal(routeMessage(route, "it25a.de", "f3e.de").ok, false);
  assert.equal(routeMessage(route, "unknown.de", "it25a.de").ok, false);
  assert.equal(routeMessage(route, "it25a.de", "unknown.de").ok, false);
});

test("normalizeDomainPattern", () => {
  assert.equal(normalizeDomainPattern("IT25A.de"), "it25a.de");
  assert.equal(normalizeDomainPattern("*.it25a.de"), "*.it25a.de");
  assert.equal(normalizeDomainPattern("*"), "*");
  for (const bad of ["", "de", "*.de", "*.", "a*.de", "*it25a.de", "it25a.de.", "x y.de"]) {
    assert.equal(normalizeDomainPattern(bad), null, bad);
  }
});
