import { test } from "node:test";
import assert from "node:assert/strict";
import {
  RateLimiter,
  checkQuota,
  dayKey,
  effectiveLimits,
  overbookedProviders,
  type QuotaDecision,
  type QuotaRequest,
} from "../src/limits.ts";
import type { Client, Provider, Snapshot } from "../src/store.ts";

const defaults = {
  maxMessageBytes: 10 * 1024 * 1024,
  maxRecipients: 20,
  perMinute: 30,
  perDay: null,
};

function client(overrides: Partial<Client> = {}): Client {
  return {
    id: 1,
    name: "c",
    secretHash: "h",
    description: null,
    enabled: true,
    expiresAt: null,
    lastUsedAt: null,
    limits: { maxMessageBytes: null, maxRecipients: null, perMinute: null, perDay: null },
    senders: [],
    recipients: [],
    reservations: [],
    ...overrides,
  };
}

function provider(name: string, dailyLimit: number | null): Provider {
  return {
    id: 1,
    name,
    host: "h",
    port: 587,
    tlsMode: "starttls",
    username: "u",
    secret: "s",
    dailyLimit,
    monthlyLimit: null,
    domains: [],
  };
}

function quota(overrides: Partial<QuotaRequest>): QuotaDecision {
  return checkQuota({
    clientId: 1,
    count: 1,
    clientDailyLimit: null,
    clientUsedToday: 0,
    providerDailyLimit: 300,
    providerMonthlyLimit: null,
    providerUsedThisMonth: 0,
    usedByClient: new Map(),
    reservedByClient: new Map(),
    ...overrides,
  });
}

test("effective limits: client value wins, default otherwise", () => {
  assert.deepEqual(effectiveLimits(client(), defaults), defaults);
  const custom = client({
    limits: { maxMessageBytes: null, maxRecipients: null, perMinute: 5, perDay: 50 },
  });
  const limits = effectiveLimits(custom, defaults);
  assert.equal(limits.perMinute, 5);
  assert.equal(limits.perDay, 50);
  assert.equal(limits.maxRecipients, 20);
});

test("dayKey follows the time zone", () => {
  const winter = new Date("2026-12-12T23:30:00Z");
  assert.equal(dayKey(winter, "UTC"), "2026-12-12");
  assert.equal(dayKey(winter, "Europe/Berlin"), "2026-12-13");
  const summer = new Date("2026-07-01T22:30:00Z");
  assert.equal(dayKey(summer, "Europe/Berlin"), "2026-07-02");
});

test("rate limiter allows `limit` events per window", () => {
  const limiter = new RateLimiter(60_000);
  assert.equal(limiter.tryTake("a", 2, 0), true);
  assert.equal(limiter.tryTake("a", 2, 1_000), true);
  assert.equal(limiter.tryTake("a", 2, 2_000), false);
  assert.equal(limiter.tryTake("b", 2, 2_000), true); // other key is independent
  assert.equal(limiter.tryTake("a", 2, 60_001), true); // the event at t=0 aged out
  assert.equal(limiter.tryTake("a", 2, 60_002), false);
});

test("rate limiter forgets idle keys on prune", () => {
  const limiter = new RateLimiter(60_000);
  limiter.tryTake("a", 1, 0);
  assert.equal(limiter.size, 1);
  limiter.prune(100_000);
  assert.equal(limiter.size, 0);
});

test("quota: no cap and no client limit means unlimited", () => {
  assert.deepEqual(quota({ providerDailyLimit: null, count: 100_000 }), { ok: true });
});

test("quota: client daily limit", () => {
  assert.deepEqual(quota({ clientDailyLimit: 10, clientUsedToday: 9 }), { ok: true });
  assert.deepEqual(quota({ clientDailyLimit: 10, clientUsedToday: 9, count: 2 }), {
    ok: false,
    reason: "client-daily-limit",
  });
});

test("quota: provider cap without reservations", () => {
  const usedByClient = new Map([[2, 299]]);
  assert.deepEqual(quota({ usedByClient }), { ok: true });
  assert.deepEqual(quota({ usedByClient, count: 2 }), {
    ok: false,
    reason: "provider-daily-limit",
  });
});

test("quota: reservations keep room for small clients", () => {
  // five small services reserve 20 each; the busy client (id 1) has no reservation
  const reservedByClient = new Map([
    [2, 20],
    [3, 20],
    [4, 20],
    [5, 20],
    [6, 20],
  ]);
  const usedByClient = new Map([[1, 190]]);
  assert.deepEqual(quota({ reservedByClient, usedByClient, count: 10 }), { ok: true });
  assert.deepEqual(quota({ reservedByClient, usedByClient, count: 11 }), {
    ok: false,
    reason: "provider-daily-limit",
  });
});

test("quota: using your own reservation never hurts others", () => {
  const reservedByClient = new Map([
    [1, 20],
    [2, 80],
  ]);
  const usedByClient = new Map([[2, 80]]);
  const request = { providerDailyLimit: 100, reservedByClient, usedByClient };
  assert.deepEqual(quota({ ...request, count: 20 }), { ok: true });
  assert.deepEqual(quota({ ...request, count: 21 }), { ok: false, reason: "provider-daily-limit" });
});

test("overbookedProviders", () => {
  const snapshot = (amounts: number[]): Snapshot => ({
    providers: [provider("brevo", 300)],
    clients: amounts.map((amount, index) =>
      client({ id: index + 1, name: `c${index}`, reservations: [{ provider: "brevo", amount }] }),
    ),
  });
  assert.deepEqual(overbookedProviders(snapshot([100, 100])), []);
  assert.deepEqual(overbookedProviders(snapshot([200, 150])), [
    { provider: "brevo", reserved: 350, limit: 300 },
  ]);
});

test("quota: provider monthly cap", () => {
  const request = { providerMonthlyLimit: 1000, providerUsedThisMonth: 999 };
  assert.deepEqual(quota(request), { ok: true });
  assert.deepEqual(quota({ ...request, count: 2 }), {
    ok: false,
    reason: "provider-monthly-limit",
  });
});
