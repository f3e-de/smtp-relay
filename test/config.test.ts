import { test } from "node:test";
import assert from "node:assert/strict";
import { ConfigError, loadConfig } from "../src/config.ts";
import { isValidHostname } from "../src/hostname.ts";

const base = { SMTP_RELAY_HOSTNAME: "smtp.example.com" };

test("hostname is required", () => {
  assert.throws(() => loadConfig({}), ConfigError);
});

test("defaults", () => {
  const config = loadConfig(base);
  assert.equal(config.hostname, "smtp.example.com");
  assert.equal(config.portImplicitTls, 4465);
  assert.equal(config.portStarttls, 4587);
  assert.equal(config.logLevel, "info");
  assert.equal(config.logRecipients, "domains");
  assert.equal(config.dayTimezone, "UTC");
  assert.equal(config.defaults.maxMessageBytes, 10 * 1024 * 1024);
  assert.equal(config.defaults.maxRecipients, 20);
  assert.equal(config.defaults.perMinute, 30);
  assert.equal(config.defaults.perDay, null);
});

test("hostname is lowercased", () => {
  const config = loadConfig({ SMTP_RELAY_HOSTNAME: "SMTP.Example.COM" });
  assert.equal(config.hostname, "smtp.example.com");
});

test("overrides are applied", () => {
  const config = loadConfig({
    ...base,
    SMTP_RELAY_DEFAULT_PER_DAY: "100",
    SMTP_RELAY_DEFAULT_MAX_SIZE_MIB: "5",
    SMTP_RELAY_LOG_RECIPIENTS: "none",
    SMTP_RELAY_DAY_TIMEZONE: "Europe/Berlin",
  });
  assert.equal(config.defaults.perDay, 100);
  assert.equal(config.defaults.maxMessageBytes, 5 * 1024 * 1024);
  assert.equal(config.logRecipients, "none");
  assert.equal(config.dayTimezone, "Europe/Berlin");
});

test("invalid values are rejected with the variable name", () => {
  const cases: Array<[string, string]> = [
    ["HOSTNAME", "bad_host"],
    ["PORT_STARTTLS", "abc"],
    ["PORT_STARTTLS", "70000"],
    ["LOG_LEVEL", "loud"],
    ["LOG_RECIPIENTS", "all"],
    ["DAY_TIMEZONE", "Mars/Base"],
    ["DEFAULT_PER_DAY", "0"],
  ];
  for (const [name, value] of cases) {
    assert.throws(
      () => loadConfig({ ...base, [`SMTP_RELAY_${name}`]: value }),
      new RegExp(`SMTP_RELAY_${name}`),
    );
  }
});

test("both ports must differ", () => {
  assert.throws(
    () =>
      loadConfig({
        ...base,
        SMTP_RELAY_PORT_IMPLICIT_TLS: "5000",
        SMTP_RELAY_PORT_STARTTLS: "5000",
      }),
    /PORT_STARTTLS/,
  );
});

test("hostname validation", () => {
  for (const ok of ["localhost", "smtp.f3e.de", "a-b.example-com"]) {
    assert.equal(isValidHostname(ok), true, ok);
  }
  for (const bad of ["", "a..b", "../etc", "-a.de", "a-.de", "a_b.de", "a/b", "a.de."]) {
    assert.equal(isValidHostname(bad), false, bad);
  }
});
