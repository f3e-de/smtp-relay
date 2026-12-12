import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { Store, StoreError } from "../src/store.ts";
import { withTempDir } from "./helpers.ts";

const brevo = {
  name: "brevo",
  host: "smtp-relay.brevo.com",
  port: 587,
  tlsMode: "starttls" as const,
  username: "login",
  secret: "supersecret",
  dailyLimit: 300,
  monthlyLimit: null,
  domains: ["it25a.de", "*.it25a.de"],
};

const appDirectory = {
  name: "app-directory",
  secretHash: "abc",
  senders: ["noreply@it25a.de"],
};

test("empty store", () => {
  const store = Store.open(":memory:");
  assert.deepEqual(store.snapshot(), { providers: [], clients: [] });
});

test("add provider", () => {
  const store = Store.open(":memory:");
  store.addProvider(brevo);
  const [provider] = store.snapshot().providers;
  assert.ok(provider);
  assert.equal(provider.name, "brevo");
  assert.equal(provider.dailyLimit, 300);
  assert.deepEqual(provider.domains, ["*.it25a.de", "it25a.de"]);
});

test("duplicate provider and duplicate domain are rejected", () => {
  const store = Store.open(":memory:");
  store.addProvider(brevo);
  assert.throws(() => store.addProvider(brevo), StoreError);
  assert.throws(
    () => store.addProvider({ ...brevo, name: "other", domains: ["it25a.de"] }),
    /already routed to provider "brevo"/,
  );
  assert.equal(store.snapshot().providers.length, 1); // failed add was rolled back
});

test("update provider", () => {
  const store = Store.open(":memory:");
  store.addProvider(brevo);
  store.updateProvider("brevo", {
    port: 465,
    tlsMode: "implicit",
    dailyLimit: null,
    addDomains: ["f3e.de"],
    removeDomains: ["*.it25a.de"],
  });
  const [provider] = store.snapshot().providers;
  assert.ok(provider);
  assert.equal(provider.port, 465);
  assert.equal(provider.tlsMode, "implicit");
  assert.equal(provider.dailyLimit, null);
  assert.equal(provider.host, "smtp-relay.brevo.com"); // untouched
  assert.deepEqual(provider.domains, ["f3e.de", "it25a.de"]);
});

test("add and update client", () => {
  const store = Store.open(":memory:");
  store.addProvider(brevo);
  store.addClient(appDirectory);
  store.updateClient("app-directory", {
    enabled: false,
    expiresAt: "2027-01-01",
    description: "IT25A app directory",
    addRecipients: ["*@f3e.de"],
    addSenders: ["info@it25a.de"],
    removeSenders: ["noreply@it25a.de"],
    limits: { perDay: 50 },
    reservations: [{ provider: "brevo", amount: 20 }],
  });
  const [client] = store.snapshot().clients;
  assert.ok(client);
  assert.equal(client.enabled, false);
  assert.equal(client.expiresAt, "2027-01-01");
  assert.equal(client.description, "IT25A app directory");
  assert.deepEqual(client.senders, ["info@it25a.de"]);
  assert.deepEqual(client.recipients, ["*@f3e.de"]);
  assert.equal(client.limits.perDay, 50);
  assert.equal(client.limits.perMinute, null);
  assert.deepEqual(client.reservations, [{ provider: "brevo", amount: 20 }]);

  store.updateClient("app-directory", { reservations: [{ provider: "brevo", amount: 0 }] });
  assert.deepEqual(store.snapshot().clients[0]?.reservations, []);
});

test("unknown names are reported", () => {
  const store = Store.open(":memory:");
  store.addClient(appDirectory);
  assert.throws(() => store.updateClient("nope", {}), /client "nope" not found/);
  assert.throws(
    () => store.updateClient("app-directory", { reservations: [{ provider: "x", amount: 5 }] }),
    /provider "x" not found/,
  );
});

test("removing a provider removes its domains and reservations", () => {
  const store = Store.open(":memory:");
  store.addProvider(brevo);
  store.addClient(appDirectory);
  store.updateClient("app-directory", { reservations: [{ provider: "brevo", amount: 20 }] });
  store.removeProvider("brevo");
  const snapshot = store.snapshot();
  assert.equal(snapshot.providers.length, 0);
  assert.deepEqual(snapshot.clients[0]?.reservations, []);
  store.removeClient("app-directory");
  assert.equal(store.snapshot().clients.length, 0);
});

test("audit log never contains secrets", () => {
  const store = Store.open(":memory:");
  store.addProvider(brevo);
  store.updateProvider("brevo", { secret: "newsecret" });
  store.addClient(appDirectory);
  store.setClientSecretHash("app-directory", "newhash");
  const log = JSON.stringify(store.recentAudit());
  assert.ok(log.includes("provider.update"));
  assert.ok(log.includes("client.reset-secret"));
  for (const secret of ["supersecret", "newsecret", "newhash", "abc"]) {
    assert.ok(!log.includes(secret), secret);
  }
});

test("dataVersion changes when another connection writes", () => {
  withTempDir((dir) => {
    const path = join(dir, "relay.db");
    const server = Store.open(path);
    const cli = Store.open(path);
    const before = server.dataVersion();
    cli.addProvider(brevo);
    assert.notEqual(server.dataVersion(), before);
    assert.equal(server.snapshot().providers.length, 1);
    server.close();
    cli.close();
  });
});

function setupQuota() {
  const store = Store.open(":memory:");
  store.addProvider({ ...brevo, dailyLimit: 10 });
  store.addClient({ name: "a", secretHash: "h", senders: ["a@it25a.de"] });
  store.addClient({ name: "b", secretHash: "h", senders: ["b@it25a.de"] });
  store.updateClient("a", { reservations: [{ provider: "brevo", amount: 4 }] });
  const snapshot = store.snapshot();
  const idOf = (name: string): number => {
    const found = snapshot.clients.find((client) => client.name === name);
    assert.ok(found);
    return found.id;
  };
  const providerId = snapshot.providers[0]?.id ?? 0;
  const consume = (clientId: number, count: number, day = "2026-12-12") =>
    store.tryConsume({
      day,
      clientId,
      providerId,
      count,
      clientDailyLimit: null,
      providerDailyLimit: 10,
      providerMonthlyLimit: null,
    });
  return { store, providerId, a: idOf("a"), b: idOf("b"), consume };
}

test("tryConsume enforces the provider quota with reservations", () => {
  const { consume, a, b } = setupQuota();
  assert.deepEqual(consume(b, 6), { ok: true });
  assert.deepEqual(consume(b, 1), { ok: false, reason: "provider-daily-limit" });
  assert.deepEqual(consume(a, 4), { ok: true }); // inside its reservation
  assert.deepEqual(consume(a, 1), { ok: false, reason: "provider-daily-limit" });
});

test("tryConsume enforces the client daily limit", () => {
  const { store, providerId, b } = setupQuota();
  const request = {
    day: "2026-12-12",
    clientId: b,
    providerId,
    clientDailyLimit: 2,
    providerDailyLimit: null,
    providerMonthlyLimit: null,
  };
  assert.deepEqual(store.tryConsume({ ...request, count: 2 }), { ok: true });
  assert.deepEqual(store.tryConsume({ ...request, count: 1 }), {
    ok: false,
    reason: "client-daily-limit",
  });
});

test("every day has its own counters", () => {
  const { consume, b } = setupQuota();
  assert.deepEqual(consume(b, 6, "2026-12-12"), { ok: true });
  assert.deepEqual(consume(b, 6, "2026-12-13"), { ok: true });
});

test("release gives deliveries back", () => {
  const { store, providerId, consume, b } = setupQuota();
  assert.deepEqual(consume(b, 6), { ok: true });
  store.release("2026-12-12", b, providerId, 6);
  assert.deepEqual(consume(b, 6), { ok: true });
});

test("usage of a deleted client still counts for the day", () => {
  const { store, consume, a, b } = setupQuota();
  consume(b, 6);
  store.removeClient("b");
  assert.deepEqual(consume(a, 5), { ok: false, reason: "provider-daily-limit" });
  assert.deepEqual(consume(a, 4), { ok: true });
});

test("pruneUsage keeps only the latest days", () => {
  const { store, consume, b } = setupQuota();
  consume(b, 1, "2026-12-10");
  consume(b, 1, "2026-12-11");
  consume(b, 1, "2026-12-12");
  store.pruneUsage(2);
  assert.equal(store.usageForDay("2026-12-10").length, 0);
  assert.equal(store.usageForDay("2026-12-11").length, 1);
  assert.equal(store.usageForDay("2026-12-12").length, 1);
});

test("tryConsume enforces the provider monthly cap across days", () => {
  const { store, providerId, b } = setupQuota();
  const consume = (day: string, count: number) =>
    store.tryConsume({
      day,
      clientId: b,
      providerId,
      count,
      clientDailyLimit: null,
      providerDailyLimit: null,
      providerMonthlyLimit: 10,
    });
  assert.deepEqual(consume("2026-12-01", 6), { ok: true });
  assert.deepEqual(consume("2026-12-15", 4), { ok: true });
  assert.deepEqual(consume("2026-12-16", 1), { ok: false, reason: "provider-monthly-limit" });
  assert.deepEqual(consume("2027-01-01", 10), { ok: true }); // a new month starts at zero
});
