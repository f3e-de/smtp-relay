import { test } from "node:test";
import assert from "node:assert/strict";
import { matchesPattern, normalizePattern, parseAddress, parseMailbox } from "../src/address.ts";

test("parseAddress lowercases and splits", () => {
  assert.deepEqual(parseAddress("NoReply@IT25A.de"), { local: "noreply", domain: "it25a.de" });
  assert.deepEqual(parseAddress("a.b+tag@sub.example.com"), {
    local: "a.b+tag",
    domain: "sub.example.com",
  });
});

test("parseAddress rejects invalid addresses", () => {
  const bad = [
    "",
    "a",
    "a@b",
    "a@@b.de",
    "@b.de",
    "a b@b.de",
    ".a@b.de",
    "a..b@b.de",
    "a@b.de.",
    '"a"@b.de',
    "a@b_c.de",
    "*@b.de",
    `${"a".repeat(65)}@b.de`,
  ];
  for (const text of bad) assert.equal(parseAddress(text), null, text);
});

test("normalizePattern accepts the three pattern kinds", () => {
  assert.equal(normalizePattern("NoReply@IT25A.de"), "noreply@it25a.de");
  assert.equal(normalizePattern("*@it25a.de"), "*@it25a.de");
  assert.equal(normalizePattern(" *@*.IT25A.de "), "*@*.it25a.de");
});

test("normalizePattern rejects everything else", () => {
  const bad = [
    "*",
    "*@",
    "*@de",
    "*@*.de",
    "a*@it25a.de",
    "*@*it25a.de",
    "@it25a.de",
    "*@it25a.de.",
  ];
  for (const text of bad) assert.equal(normalizePattern(text), null, text);
});

test("matchesPattern", () => {
  const at = (text: string) => {
    const address = parseAddress(text);
    assert.ok(address);
    return address;
  };
  assert.equal(matchesPattern("noreply@it25a.de", at("NoReply@it25a.de")), true);
  assert.equal(matchesPattern("noreply@it25a.de", at("other@it25a.de")), false);
  assert.equal(matchesPattern("*@it25a.de", at("x@it25a.de")), true);
  assert.equal(matchesPattern("*@it25a.de", at("x@mail.it25a.de")), false);
  assert.equal(matchesPattern("*@*.it25a.de", at("x@mail.it25a.de")), true);
  assert.equal(matchesPattern("*@*.it25a.de", at("x@a.b.it25a.de")), true);
  assert.equal(matchesPattern("*@*.it25a.de", at("x@it25a.de")), false);
  assert.equal(matchesPattern("*@*.it25a.de", at("x@evilit25a.de")), false);
});

test("parseMailbox accepts the supported forms", () => {
  const expected = { local: "noreply", domain: "it25a.de" };
  const good = [
    "noreply@it25a.de",
    "<noreply@it25a.de>",
    "IT25A <noreply@it25a.de>",
    '"IT25A, Kurs" <noreply@it25a.de>',
    "Dr. IT =?UTF-8?Q?=C3=BC?= <noreply@it25a.de>",
    '"a<b@evil.de>" <noreply@it25a.de>',
    "  noreply@it25a.de  ",
  ];
  for (const value of good) assert.deepEqual(parseMailbox(value), expected, value);
});

test("parseMailbox rejects lists, groups, comments and broken input", () => {
  const bad = [
    "",
    "a@it25a.de, b@it25a.de",
    "A <a@it25a.de>, B <b@it25a.de>",
    "a@it25a.de (b@evil.de)",
    "Name (c) <a@it25a.de>",
    "undisclosed: a@it25a.de;",
    "<a@it25a.de",
    "a@it25a.de>",
    "Name <a@it25a.de> trailing",
    '"unterminated <a@it25a.de>',
    "a@it25a.de <b@it25a.de>",
    "< a@it25a.de >",
  ];
  for (const value of bad) assert.equal(parseMailbox(value), null, value);
});
