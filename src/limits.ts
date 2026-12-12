import type { Config } from "./config.ts";
import type { Client, Snapshot } from "./store.ts";

export interface EffectiveLimits {
  maxMessageBytes: number;
  maxRecipients: number;
  perMinute: number;
  perDay: number | null; // null = unlimited
}

// A value set on the client wins, otherwise the server default applies.
export function effectiveLimits(client: Client, defaults: Config["defaults"]): EffectiveLimits {
  return {
    maxMessageBytes: client.limits.maxMessageBytes ?? defaults.maxMessageBytes,
    maxRecipients: client.limits.maxRecipients ?? defaults.maxRecipients,
    perMinute: client.limits.perMinute ?? defaults.perMinute,
    perDay: client.limits.perDay ?? defaults.perDay,
  };
}

// "YYYY-MM-DD" of the given moment in the given time zone (the day boundary).
export function dayKey(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const get = (type: string): string => parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

// Sliding window kept in memory. `now` is passed in (milliseconds) to keep it testable.
export class RateLimiter {
  readonly #windowMs: number;
  readonly #events = new Map<string, number[]>();

  constructor(windowMs: number) {
    this.#windowMs = windowMs;
  }

  get size(): number {
    return this.#events.size;
  }

  // Records one event and returns true, unless `limit` events already
  // happened within the window; then nothing is recorded and false is returned.
  tryTake(key: string, limit: number, now: number): boolean {
    const cutoff = now - this.#windowMs;
    const recent = (this.#events.get(key) ?? []).filter((time) => time > cutoff);
    const allowed = recent.length < limit;
    if (allowed) recent.push(now);
    this.#events.set(key, recent);
    return allowed;
  }

  // Forgets keys without recent events. Call it now and then.
  prune(now: number): void {
    const cutoff = now - this.#windowMs;
    for (const [key, events] of this.#events) {
      if (!events.some((time) => time > cutoff)) this.#events.delete(key);
    }
  }
}

export interface QuotaRequest {
  clientId: number;
  count: number; // recipient deliveries this message would add
  clientDailyLimit: number | null; // over all providers
  clientUsedToday: number; // over all providers
  providerDailyLimit: number | null;
  providerMonthlyLimit: number | null;
  providerUsedThisMonth: number; // all clients, calendar month, incl. today
  usedByClient: ReadonlyMap<number, number>; // today, at this provider
  reservedByClient: ReadonlyMap<number, number>; // at this provider
}

export type QuotaDecision =
  | { ok: true }
  | { ok: false; reason: "client-daily-limit" | "provider-monthly-limit" | "provider-daily-limit" };

// Accepts a message only if, afterwards, the sum over all clients of
// max(used today, reserved) stays within the provider's daily limit.
export function checkQuota(request: QuotaRequest): QuotaDecision {
  const { clientId, count, clientDailyLimit, providerDailyLimit } = request;
  if (clientDailyLimit !== null && request.clientUsedToday + count > clientDailyLimit) {
    return { ok: false, reason: "client-daily-limit" };
  }
  if (
    request.providerMonthlyLimit !== null &&
    request.providerUsedThisMonth + count > request.providerMonthlyLimit
  ) {
    return { ok: false, reason: "provider-monthly-limit" };
  }
  if (providerDailyLimit !== null) {
    const ids = new Set([
      ...request.usedByClient.keys(),
      ...request.reservedByClient.keys(),
      clientId,
    ]);
    let total = 0;
    for (const id of ids) {
      const used = (request.usedByClient.get(id) ?? 0) + (id === clientId ? count : 0);
      total += Math.max(used, request.reservedByClient.get(id) ?? 0);
    }
    if (total > providerDailyLimit) return { ok: false, reason: "provider-daily-limit" };
  }
  return { ok: true };
}

// Providers whose clients reserve more than the provider's daily limit (LIM-8).
export function overbookedProviders(
  snapshot: Snapshot,
): Array<{ provider: string; reserved: number; limit: number }> {
  const reserved = new Map<string, number>();
  for (const client of snapshot.clients) {
    for (const reservation of client.reservations) {
      reserved.set(
        reservation.provider,
        (reserved.get(reservation.provider) ?? 0) + reservation.amount,
      );
    }
  }
  const result: Array<{ provider: string; reserved: number; limit: number }> = [];
  for (const provider of snapshot.providers) {
    const total = reserved.get(provider.name) ?? 0;
    if (provider.dailyLimit !== null && total > provider.dailyLimit) {
      result.push({ provider: provider.name, reserved: total, limit: provider.dailyLimit });
    }
  }
  return result;
}
