import { test } from "node:test";
import assert from "node:assert/strict";
import { checkMessageSender, type SenderResult } from "../src/sender.ts";

const patterns = ["noreply@it25a.de", "*@*.f3e.de"];

function message(...headers: string[]): Buffer {
  return Buffer.from(`${headers.join("\r\n")}\r\n\r\nHello\r\n`, "latin1");
}

const outcome = (result: SenderResult): string => (result.ok ? "ok" : result.kind);

test("accepts a matching From, with display name and any case", () => {
  const result = checkMessageSender(patterns, message("From: IT25A <NoReply@it25a.de>", "X: y"));
  assert.deepEqual(result, { ok: true, from: { local: "noreply", domain: "it25a.de" } });
  assert.equal(outcome(checkMessageSender(patterns, message("FROM: noreply@it25a.de"))), "ok");
});

test("wildcard patterns", () => {
  assert.equal(outcome(checkMessageSender(patterns, message("From: a@mail.f3e.de"))), "ok");
  assert.equal(outcome(checkMessageSender(patterns, message("From: a@f3e.de"))), "denied");
});

test("denies a From that does not match", () => {
  assert.equal(outcome(checkMessageSender(patterns, message("From: x@evil.de"))), "denied");
  assert.equal(outcome(checkMessageSender(patterns, message("From: other@it25a.de"))), "denied");
});

test("From must be present exactly once and be a single plain mailbox", () => {
  const bad = [
    message("Subject: no from"),
    message("From: noreply@it25a.de", "From: noreply@it25a.de"),
    message("From: noreply@it25a.de, x@evil.de"),
    message("From: noreply@it25a.de (x@evil.de)"),
    Buffer.from("garbage without colon\r\n\r\n"),
  ];
  for (const raw of bad) assert.equal(outcome(checkMessageSender(patterns, raw)), "malformed");
});

test("Sender header must match too, Reply-To is free", () => {
  const from = "From: noreply@it25a.de";
  assert.equal(
    outcome(checkMessageSender(patterns, message(from, "Sender: noreply@it25a.de"))),
    "ok",
  );
  assert.equal(outcome(checkMessageSender(patterns, message(from, "Sender: x@evil.de"))), "denied");
  assert.equal(
    outcome(
      checkMessageSender(
        patterns,
        message(from, "Sender: noreply@it25a.de", "Sender: noreply@it25a.de"),
      ),
    ),
    "malformed",
  );
  assert.equal(
    outcome(checkMessageSender(patterns, message(from, "Sender: a@x.de, b@y.de"))),
    "malformed",
  );
  assert.equal(outcome(checkMessageSender(patterns, message(from, "Reply-To: x@evil.de"))), "ok");
});
