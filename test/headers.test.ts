import { test } from "node:test";
import assert from "node:assert/strict";
import { findHeaders, parseHeaders } from "../src/headers.ts";

const buf = (text: string) => Buffer.from(text, "latin1");

test("parses simple headers and ignores the body", () => {
  const result = parseHeaders(buf("From: a@b.de\r\nSubject:  Hi\r\n\r\nBody: not a header\r\n"));
  assert.ok(result.ok);
  assert.deepEqual(result.headers, [
    { name: "From", value: "a@b.de" },
    { name: "Subject", value: "Hi" },
  ]);
});

test("unfolds continuation lines", () => {
  const result = parseHeaders(buf("Subject: one\r\n two\r\n\tthree\r\n\r\n"));
  assert.ok(result.ok);
  assert.equal(result.headers[0]?.value, "one two\tthree");
});

test("a message without a blank line is all headers", () => {
  const result = parseHeaders(buf("From: a@b.de\r\n"));
  assert.ok(result.ok);
  assert.equal(result.headers.length, 1);
});

test("a message starting with an empty line has no headers", () => {
  const result = parseHeaders(buf("\r\nBody"));
  assert.ok(result.ok);
  assert.deepEqual(result.headers, []);
});

test("malformed header blocks are rejected", () => {
  const bad = [
    "Hello\r\n\r\n",
    "Bad Name: x\r\n\r\n",
    ": no name\r\n\r\n",
    " continuation first\r\nFrom: a@b.de\r\n\r\n",
    "From: a@b.de\r\nX: nul\0byte\r\n\r\n",
    "From: a@b.de\nSubject: bare lf\r\n\r\n",
    "From: a@b.de\rSubject: bare cr\r\n\r\n",
  ];
  for (const text of bad) assert.equal(parseHeaders(buf(text)).ok, false, JSON.stringify(text));
});

test("line length limit is 998 bytes", () => {
  assert.ok(parseHeaders(buf(`X: ${"a".repeat(995)}\r\n\r\n`)).ok);
  assert.equal(parseHeaders(buf(`X: ${"a".repeat(996)}\r\n\r\n`)).ok, false);
});

test("header block size limit", () => {
  const line = `X: ${"a".repeat(900)}\r\n`;
  assert.equal(parseHeaders(buf(`${line.repeat(80)}\r\nBody`)).ok, false);
});

test("findHeaders is case-insensitive", () => {
  const result = parseHeaders(buf("FROM: a@b.de\r\nfrom: c@d.de\r\nX: y\r\n\r\n"));
  assert.ok(result.ok);
  assert.equal(findHeaders(result.headers, "From").length, 2);
});
