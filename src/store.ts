import type { DatabaseSync, SQLInputValue, SQLOutputValue } from "node:sqlite";
import { openDatabase } from "./db.ts";
import { checkQuota, type QuotaDecision } from "./limits.ts";

export type TlsMode = "starttls" | "implicit";

export interface Provider {
  id: number;
  name: string;
  host: string;
  port: number;
  tlsMode: TlsMode;
  username: string;
  secret: string;
  dailyLimit: number | null; // null = no cap known
  monthlyLimit: number | null;
  domains: string[];
}

// null = use the server default
export interface ClientLimits {
  maxMessageBytes: number | null;
  maxRecipients: number | null;
  perMinute: number | null;
  perDay: number | null;
}

export interface Client {
  id: number;
  name: string;
  secretHash: string;
  description: string | null;
  enabled: boolean;
  expiresAt: string | null;
  lastUsedAt: string | null;
  limits: ClientLimits;
  senders: string[];
  recipients: string[]; // empty = any recipient
  reservations: Array<{ provider: string; amount: number }>;
}

export interface Snapshot {
  providers: Provider[];
  clients: Client[];
}

export interface NewProvider {
  name: string;
  host: string;
  port: number;
  tlsMode: TlsMode;
  username: string;
  secret: string;
  dailyLimit: number | null;
  monthlyLimit: number | null;
  domains: string[];
}

export interface ProviderPatch {
  host?: string;
  port?: number;
  tlsMode?: TlsMode;
  username?: string;
  secret?: string;
  dailyLimit?: number | null;
  monthlyLimit?: number | null;
  addDomains?: string[];
  removeDomains?: string[];
}

export interface NewClient {
  name: string;
  secretHash: string;
  description?: string | null;
  senders: string[];
}

export interface ClientPatch {
  description?: string | null;
  enabled?: boolean;
  expiresAt?: string | null;
  limits?: Partial<ClientLimits>;
  addSenders?: string[];
  removeSenders?: string[];
  addRecipients?: string[];
  removeRecipients?: string[];
  reservations?: Array<{ provider: string; amount: number }>; // amount 0 removes
}

export interface AuditEntry {
  at: string;
  action: string;
  subject: string;
  details: string | null;
}

export interface ConsumeRequest {
  day: string;
  clientId: number;
  providerId: number;
  count: number;
  clientDailyLimit: number | null;
  providerDailyLimit: number | null;
  providerMonthlyLimit: number | null;
}

export interface UsageRow {
  clientId: number;
  providerId: number;
  deliveries: number;
}

// Errors meant to be shown to the person using the CLI.
export class StoreError extends Error {}

type Row = Record<string, SQLOutputValue>;

function text(row: Row, key: string): string {
  const value = row[key];
  if (typeof value !== "string") throw new Error(`column ${key}: expected text`);
  return value;
}

function textOrNull(row: Row, key: string): string | null {
  return row[key] === null ? null : text(row, key);
}

function int(row: Row, key: string): number {
  const value = row[key];
  if (typeof value !== "number") throw new Error(`column ${key}: expected integer`);
  return value;
}

function intOrNull(row: Row, key: string): number | null {
  return row[key] === null ? null : int(row, key);
}

function toTlsMode(value: string): TlsMode {
  if (value === "starttls" || value === "implicit") return value;
  throw new Error(`unknown tls mode: ${value}`);
}

function groupValues(rows: Row[]): Map<number, string[]> {
  const map = new Map<number, string[]>();
  for (const row of rows) {
    const owner = int(row, "owner");
    const list = map.get(owner) ?? [];
    list.push(text(row, "value"));
    map.set(owner, list);
  }
  return map;
}

function changedKeys(patch: object): string[] {
  return Object.entries(patch)
    .filter(([, value]) => value !== undefined)
    .map(([key]) => key);
}

const now = (): string => new Date().toISOString();

export class Store {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  static open(path: string): Store {
    return new Store(openDatabase(path));
  }

  close(): void {
    this.#db.close();
  }

  // Changes whenever ANOTHER connection (the CLI) has written to the database.
  dataVersion(): number {
    const row = this.#db.prepare("PRAGMA data_version").get();
    return row === undefined ? 0 : int(row, "data_version");
  }

  backup(path: string): void {
    this.#db.prepare("VACUUM INTO ?").run(path);
  }

  snapshot(): Snapshot {
    return this.#tx("BEGIN", () => {
      const db = this.#db;
      const domains = groupValues(
        db
          .prepare(
            "SELECT provider_id AS owner, pattern AS value FROM provider_domains ORDER BY pattern",
          )
          .all(),
      );
      const senders = groupValues(
        db
          .prepare(
            "SELECT client_id AS owner, pattern AS value FROM client_senders ORDER BY pattern",
          )
          .all(),
      );
      const recipients = groupValues(
        db
          .prepare(
            "SELECT client_id AS owner, pattern AS value FROM client_recipients ORDER BY pattern",
          )
          .all(),
      );

      const reservations = new Map<number, Array<{ provider: string; amount: number }>>();
      const reservationRows = db
        .prepare(
          `SELECT r.client_id, p.name AS provider, r.amount
           FROM client_reservations r JOIN providers p ON p.id = r.provider_id
           ORDER BY p.name`,
        )
        .all();
      for (const row of reservationRows) {
        const clientId = int(row, "client_id");
        const list = reservations.get(clientId) ?? [];
        list.push({ provider: text(row, "provider"), amount: int(row, "amount") });
        reservations.set(clientId, list);
      }

      const providers = db
        .prepare("SELECT * FROM providers ORDER BY name")
        .all()
        .map((row): Provider => {
          const id = int(row, "id");
          return {
            id,
            name: text(row, "name"),
            host: text(row, "host"),
            port: int(row, "port"),
            tlsMode: toTlsMode(text(row, "tls_mode")),
            username: text(row, "username"),
            secret: text(row, "secret"),
            dailyLimit: intOrNull(row, "daily_limit"),
            monthlyLimit: intOrNull(row, "monthly_limit"),
            domains: domains.get(id) ?? [],
          };
        });

      const clients = db
        .prepare("SELECT * FROM clients ORDER BY name")
        .all()
        .map((row): Client => {
          const id = int(row, "id");
          return {
            id,
            name: text(row, "name"),
            secretHash: text(row, "secret_hash"),
            description: textOrNull(row, "description"),
            enabled: int(row, "enabled") === 1,
            expiresAt: textOrNull(row, "expires_at"),
            lastUsedAt: textOrNull(row, "last_used_at"),
            limits: {
              maxMessageBytes: intOrNull(row, "max_message_bytes"),
              maxRecipients: intOrNull(row, "max_recipients"),
              perMinute: intOrNull(row, "per_minute"),
              perDay: intOrNull(row, "per_day"),
            },
            senders: senders.get(id) ?? [],
            recipients: recipients.get(id) ?? [],
            reservations: reservations.get(id) ?? [],
          };
        });

      return { providers, clients };
    });
  }

  recentAudit(limit = 20): AuditEntry[] {
    return this.#db
      .prepare("SELECT at, action, subject, details FROM audit ORDER BY id DESC LIMIT ?")
      .all(limit)
      .map((row) => ({
        at: text(row, "at"),
        action: text(row, "action"),
        subject: text(row, "subject"),
        details: textOrNull(row, "details"),
      }));
  }

  // Remembers when a client last authenticated successfully.
  touchClient(id: number): void {
    this.#db.prepare("UPDATE clients SET last_used_at = ? WHERE id = ?").run(now(), id);
  }

  // Checks the daily limits and, if they allow it, counts `count` deliveries,
  // all in one transaction. Call release() if the delivery then fails upstream.
  tryConsume(request: ConsumeRequest): QuotaDecision {
    const { day, clientId, providerId, count } = request;
    return this.#tx("BEGIN IMMEDIATE", () => {
      const db = this.#db;
      const totalRow = db
        .prepare(
          "SELECT COALESCE(SUM(deliveries), 0) AS total FROM usage_daily WHERE day = ? AND client_id = ?",
        )
        .get(day, clientId);
      const monthRow = db
        .prepare(
          `SELECT COALESCE(SUM(deliveries), 0) AS total FROM usage_daily
        WHERE provider_id = ? AND substr(day, 1, 7) = ?`,
        )
        .get(providerId, day.slice(0, 7));

      const usedByClient = new Map<number, number>();
      const usedRows = db
        .prepare("SELECT client_id, deliveries FROM usage_daily WHERE day = ? AND provider_id = ?")
        .all(day, providerId);
      for (const row of usedRows) usedByClient.set(int(row, "client_id"), int(row, "deliveries"));

      const reservedByClient = new Map<number, number>();
      const reservedRows = db
        .prepare("SELECT client_id, amount FROM client_reservations WHERE provider_id = ?")
        .all(providerId);
      for (const row of reservedRows)
        reservedByClient.set(int(row, "client_id"), int(row, "amount"));

      const decision = checkQuota({
        clientId,
        count,
        clientDailyLimit: request.clientDailyLimit,
        clientUsedToday: totalRow === undefined ? 0 : int(totalRow, "total"),
        providerDailyLimit: request.providerDailyLimit,
        providerMonthlyLimit: request.providerMonthlyLimit,
        providerUsedThisMonth: monthRow === undefined ? 0 : int(monthRow, "total"),
        usedByClient,
        reservedByClient,
      });
      if (decision.ok) {
        db.prepare(
          `INSERT INTO usage_daily (day, client_id, provider_id, deliveries)
           VALUES (?, ?, ?, ?)
           ON CONFLICT (day, client_id, provider_id)
           DO UPDATE SET deliveries = deliveries + excluded.deliveries`,
        ).run(day, clientId, providerId, count);
      }
      return decision;
    });
  }

  // Takes back deliveries that were counted but never reached the provider.
  release(day: string, clientId: number, providerId: number, count: number): void {
    this.#db
      .prepare(
        `UPDATE usage_daily SET deliveries = MAX(0, deliveries - ?)
         WHERE day = ? AND client_id = ? AND provider_id = ?`,
      )
      .run(count, day, clientId, providerId);
  }

  usageForDay(day: string): UsageRow[] {
    return this.#db
      .prepare("SELECT client_id, provider_id, deliveries FROM usage_daily WHERE day = ?")
      .all(day)
      .map((row) => ({
        clientId: int(row, "client_id"),
        providerId: int(row, "provider_id"),
        deliveries: int(row, "deliveries"),
      }));
  }

  // Keeps only the most recent `keepDays` days that have any usage. The default
  // covers the whole current month, which the monthly cap needs.
  pruneUsage(keepDays = 62): void {
    this.#db
      .prepare(
        `DELETE FROM usage_daily WHERE day NOT IN
           (SELECT DISTINCT day FROM usage_daily ORDER BY day DESC LIMIT ?)`,
      )
      .run(keepDays);
  }

  addProvider(input: NewProvider): void {
    this.#tx("BEGIN IMMEDIATE", () => {
      if (this.#findId("providers", input.name) !== undefined) {
        throw new StoreError(`provider "${input.name}" already exists`);
      }
      const result = this.#db
        .prepare(
          `INSERT INTO providers
          (name, host, port, tls_mode, username, secret, daily_limit, monthly_limit, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          input.name,
          input.host,
          input.port,
          input.tlsMode,
          input.username,
          input.secret,
          input.dailyLimit,
          input.monthlyLimit,
          now(),
        );
      this.#addDomains(Number(result.lastInsertRowid), input.domains);
      this.#audit("provider.add", input.name, { host: input.host, domains: input.domains });
    });
  }

  updateProvider(name: string, patch: ProviderPatch): void {
    this.#tx("BEGIN IMMEDIATE", () => {
      const id = this.#requireId("providers", name);
      this.#update("providers", id, {
        host: patch.host,
        port: patch.port,
        tls_mode: patch.tlsMode,
        username: patch.username,
        secret: patch.secret,
        daily_limit: patch.dailyLimit,
        monthly_limit: patch.monthlyLimit,
      });
      for (const pattern of patch.removeDomains ?? []) {
        this.#db
          .prepare("DELETE FROM provider_domains WHERE provider_id = ? AND pattern = ?")
          .run(id, pattern);
      }
      this.#addDomains(id, patch.addDomains ?? []);
      this.#audit("provider.update", name, changedKeys(patch));
    });
  }

  removeProvider(name: string): void {
    this.#tx("BEGIN IMMEDIATE", () => {
      const id = this.#requireId("providers", name);
      this.#db.prepare("DELETE FROM providers WHERE id = ?").run(id);
      this.#audit("provider.remove", name);
    });
  }

  addClient(input: NewClient): void {
    this.#tx("BEGIN IMMEDIATE", () => {
      if (this.#findId("clients", input.name) !== undefined) {
        throw new StoreError(`client "${input.name}" already exists`);
      }
      const result = this.#db
        .prepare(
          `INSERT INTO clients (name, secret_hash, description, enabled, created_at)
           VALUES (?, ?, ?, 1, ?)`,
        )
        .run(input.name, input.secretHash, input.description ?? null, now());
      this.#changeSet("client_senders", Number(result.lastInsertRowid), input.senders, []);
      this.#audit("client.add", input.name, { senders: input.senders });
    });
  }

  updateClient(name: string, patch: ClientPatch): void {
    this.#tx("BEGIN IMMEDIATE", () => {
      const id = this.#requireId("clients", name);
      this.#update("clients", id, {
        description: patch.description,
        enabled: patch.enabled === undefined ? undefined : patch.enabled ? 1 : 0,
        expires_at: patch.expiresAt,
        max_message_bytes: patch.limits?.maxMessageBytes,
        max_recipients: patch.limits?.maxRecipients,
        per_minute: patch.limits?.perMinute,
        per_day: patch.limits?.perDay,
      });
      this.#changeSet("client_senders", id, patch.addSenders, patch.removeSenders);
      this.#changeSet("client_recipients", id, patch.addRecipients, patch.removeRecipients);
      for (const reservation of patch.reservations ?? []) {
        const providerId = this.#requireId("providers", reservation.provider);
        if (reservation.amount === 0) {
          this.#db
            .prepare("DELETE FROM client_reservations WHERE client_id = ? AND provider_id = ?")
            .run(id, providerId);
        } else {
          this.#db
            .prepare(
              `INSERT INTO client_reservations (client_id, provider_id, amount)
               VALUES (?, ?, ?)
               ON CONFLICT (client_id, provider_id) DO UPDATE SET amount = excluded.amount`,
            )
            .run(id, providerId, reservation.amount);
        }
      }
      this.#audit("client.update", name, changedKeys(patch));
    });
  }

  setClientSecretHash(name: string, secretHash: string): void {
    this.#tx("BEGIN IMMEDIATE", () => {
      const id = this.#requireId("clients", name);
      this.#update("clients", id, { secret_hash: secretHash });
      this.#audit("client.reset-secret", name);
    });
  }

  removeClient(name: string): void {
    this.#tx("BEGIN IMMEDIATE", () => {
      const id = this.#requireId("clients", name);
      this.#db.prepare("DELETE FROM clients WHERE id = ?").run(id);
      this.#audit("client.remove", name);
    });
  }

  #tx<T>(begin: "BEGIN" | "BEGIN IMMEDIATE", fn: () => T): T {
    this.#db.exec(begin);
    try {
      const result = fn();
      this.#db.exec("COMMIT");
      return result;
    } catch (err) {
      this.#db.exec("ROLLBACK");
      throw err;
    }
  }

  #findId(table: "providers" | "clients", name: string): number | undefined {
    const row = this.#db.prepare(`SELECT id FROM ${table} WHERE name = ?`).get(name);
    return row === undefined ? undefined : int(row, "id");
  }

  #requireId(table: "providers" | "clients", name: string): number {
    const id = this.#findId(table, name);
    if (id === undefined) {
      throw new StoreError(`${table === "providers" ? "provider" : "client"} "${name}" not found`);
    }
    return id;
  }

  // Column names are literals from the callers above, never user input.
  // undefined = leave unchanged, null = set to NULL.
  #update(
    table: "providers" | "clients",
    id: number,
    values: Record<string, SQLInputValue | undefined>,
  ): void {
    const assignments: string[] = [];
    const params: SQLInputValue[] = [];
    for (const [column, value] of Object.entries(values)) {
      if (value === undefined) continue;
      assignments.push(`${column} = ?`);
      params.push(value);
    }
    if (assignments.length === 0) return;
    this.#db
      .prepare(`UPDATE ${table} SET ${assignments.join(", ")} WHERE id = ?`)
      .run(...params, id);
  }

  #addDomains(providerId: number, patterns: string[]): void {
    for (const pattern of patterns) {
      const owner = this.#db
        .prepare(
          `SELECT p.name FROM provider_domains d JOIN providers p ON p.id = d.provider_id
           WHERE d.pattern = ?`,
        )
        .get(pattern);
      if (owner !== undefined) {
        throw new StoreError(
          `domain "${pattern}" is already routed to provider "${text(owner, "name")}"`,
        );
      }
      this.#db
        .prepare("INSERT INTO provider_domains (pattern, provider_id) VALUES (?, ?)")
        .run(pattern, providerId);
    }
  }

  #changeSet(
    table: "client_senders" | "client_recipients",
    clientId: number,
    add: string[] = [],
    remove: string[] = [],
  ): void {
    for (const pattern of remove) {
      this.#db
        .prepare(`DELETE FROM ${table} WHERE client_id = ? AND pattern = ?`)
        .run(clientId, pattern);
    }
    for (const pattern of add) {
      this.#db
        .prepare(`INSERT OR IGNORE INTO ${table} (client_id, pattern) VALUES (?, ?)`)
        .run(clientId, pattern);
    }
  }

  // Details must never contain secrets: pass names of changed fields, not values.
  #audit(action: string, subject: string, details?: unknown): void {
    this.#db
      .prepare("INSERT INTO audit (at, action, subject, details) VALUES (?, ?, ?, ?)")
      .run(now(), action, subject, details === undefined ? null : JSON.stringify(details));
  }
}
