import { test } from "node:test";
import assert from "node:assert/strict";
import type { LogLevel } from "../src/config.ts";
import { createLogger } from "../src/logger.ts";

function setup(level: LogLevel) {
  const lines: string[] = [];
  const logger = createLogger(level, (line) => {
    lines.push(line);
  });
  return { lines, logger };
}

function entry(lines: string[], index: number): Record<string, unknown> {
  const line = lines[index];
  assert.ok(line !== undefined);
  return JSON.parse(line) as Record<string, unknown>;
}

test("writes one JSON object per entry", () => {
  const { lines, logger } = setup("info");
  logger.info("hello", { count: 1 });
  const first = entry(lines, 0);
  assert.equal(first.level, "info");
  assert.equal(first.event, "hello");
  assert.equal(first.count, 1);
  assert.equal(typeof first.time, "string");
});

test("entries below the level are dropped", () => {
  const { lines, logger } = setup("warn");
  logger.debug("a");
  logger.info("b");
  logger.warn("c");
  logger.error("d");
  assert.equal(lines.length, 2);
});

test("child loggers add their fields", () => {
  const { lines, logger } = setup("info");
  logger.child({ conn: "c1" }).info("hello");
  assert.equal(entry(lines, 0).conn, "c1");
});

test("fixed keys connot be overridden", () => {
  const { lines, logger } = setup("info");
  logger.info("real", { event: "fake", level: "debug" });
  assert.equal(entry(lines, 0).event, "real");
  assert.equal(entry(lines, 0).level, "info");
});

test("errors are serialized without stack", () => {
  const { lines, logger } = setup("info");
  logger.info("failed", { err: new Error("boom") });
  assert.deepEqual(entry(lines, 0).err, { name: "Error", message: "boom" });
});
