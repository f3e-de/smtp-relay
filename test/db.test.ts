import { test } from "node:test";
import assert from "node:assert/strict";
import { statSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { SCHEMA_VERSION, openDatabase } from "../src/db.ts";
import { withTempDir } from "./helpers.ts";

test("opening twice keeps the schema version", () => {
  withTempDir((dir) => {
    const path = join(dir, "relay.db");
    openDatabase(path).close();
    const db = openDatabase(path);
    const row = db.prepare("PRAGMA user_version").get();
    assert.equal(row?.user_version, SCHEMA_VERSION);
    db.close();
  });
});

test("a database from a newer version is rejected", () => {
  withTempDir((dir) => {
    const path = join(dir, "relay.db");
    const raw = new DatabaseSync(path);
    raw.exec("PRAGMA user_version = 999");
    raw.close();
    assert.throws(() => openDatabase(path), /newer version/);
  });
});

test("new database file is private", { skip: process.platform === "win32" }, () => {
  withTempDir((dir) => {
    const path = join(dir, "relay.db");
    openDatabase(path).close();
    assert.equal(statSync(path).mode & 0o777, 0o600);
  });
});
