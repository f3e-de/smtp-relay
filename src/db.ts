import { closeSync, existsSync, openSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

// Forward-only: never edit a migration that has been released, append a new one.
// The position in this list (starting at 1) is the schema version.
const MIGRATIONS: string[] = [
  `
  CREATE TABLE providers (
    id          INTEGER PRIMARY KEY,
    name        TEXT NOT NULL UNIQUE,
    host        TEXT NOT NULL,
    port        INTEGER NOT NULL CHECK (port BETWEEN 1 AND 65535),
    tls_mode    TEXT NOT NULL CHECK (tls_mode IN ('starttls', 'implicit')),
    username    TEXT NOT NULL,
    secret      TEXT NOT NULL,
    daily_limit INTEGER CHECK (daily_limit > 0),
    created_at  TEXT NOT NULL
  );

  -- pattern is an exact domain, "*.domain" or "*"; one pattern routes to one provider.
  CREATE TABLE provider_domains (
    pattern     TEXT PRIMARY KEY,
    provider_id INTEGER NOT NULL REFERENCES providers (id) ON DELETE CASCADE
  );

  CREATE TABLE clients (
    id                INTEGER PRIMARY KEY,
    name              TEXT NOT NULL UNIQUE,
    secret_hash       TEXT NOT NULL,
    description       TEXT,
    enabled           INTEGER NOT NULL DEFAULT 1,
    expires_at        TEXT,
    max_message_bytes INTEGER CHECK (max_message_bytes > 0),
    max_recipients    INTEGER CHECK (max_recipients > 0),
    per_minute        INTEGER CHECK (per_minute > 0),
    per_day           INTEGER CHECK (per_day > 0),
    last_used_at      TEXT,
    created_at        TEXT NOT NULL
  );

  CREATE TABLE client_senders (
    client_id INTEGER NOT NULL REFERENCES clients (id) ON DELETE CASCADE,
    pattern   TEXT NOT NULL,
    PRIMARY KEY (client_id, pattern)
  );

  CREATE TABLE client_recipients (
    client_id INTEGER NOT NULL REFERENCES clients (id) ON DELETE CASCADE,
    pattern   TEXT NOT NULL,
    PRIMARY KEY (client_id, pattern)
  );

  CREATE TABLE client_reservations (
    client_id   INTEGER NOT NULL REFERENCES clients (id) ON DELETE CASCADE,
    provider_id INTEGER NOT NULL REFERENCES providers (id) ON DELETE CASCADE,
    amount      INTEGER NOT NULL CHECK (amount > 0),
    PRIMARY KEY (client_id, provider_id)
  );

  CREATE TABLE audit (
    id      INTEGER PRIMARY KEY,
    at      TEXT NOT NULL,
    action  TEXT NOT NULL,
    subject TEXT NOT NULL,
    details TEXT
  );
  `,

  `
  ALTER TABLE providers ADD COLUMN monthly_limit INTEGER CHECK (monthly_limit > 0);

  -- No foreign key to clients on purpose: what a deleted client sent today
  -- still counts against the provider's daily cap.
  CREATE TABLE usage_daily (
    day         TEXT NOT NULL,
    client_id   INTEGER NOT NULL,
    provider_id INTEGER NOT NULL REFERENCES providers (id) ON DELETE CASCADE,
    deliveries  INTEGER NOT NULL CHECK (deliveries >= 0),
    PRIMARY KEY (day, client_id, provider_id)
  );
  `,
];

export const SCHEMA_VERSION = MIGRATIONS.length;

function userVersion(db: DatabaseSync): number {
  const row = db.prepare("PRAGMA user_version").get() as { user_version: number } | undefined;
  return row?.user_version ?? 0;
}

export function migrate(db: DatabaseSync): void {
  if (userVersion(db) > SCHEMA_VERSION) {
    throw new Error("database was created by a newer version of smtp-relay");
  }
  for (let version = userVersion(db) + 1; version <= SCHEMA_VERSION; version++) {
    // IMMEDIATE and the re-check keep two processes from applying the same migration.
    db.exec("BEGIN IMMEDIATE");
    try {
      if (userVersion(db) < version) {
        db.exec(MIGRATIONS[version - 1] as string);
        db.exec(`PRAGMA user_version = ${version}`);
      }
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
  }
}

export function openDatabase(path: string): DatabaseSync {
  // Create the file ourselves so it is private (it contains provider secrets).
  if (path !== ":memory:" && !existsSync(path)) closeSync(openSync(path, "a", 0o600));
  const db = new DatabaseSync(path);
  try {
    db.exec("PRAGMA busy_timeout = 5000");
    db.exec("PRAGMA foreign_keys = ON");
    db.exec("PRAGMA journal_mode = WAL");
    migrate(db);
  } catch (err) {
    db.close();
    throw err;
  }
  return db;
}
