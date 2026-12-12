import { test } from "node:test";
import assert from "node:assert/strict";
import {
  SECRET_ALPHABET,
  SECRET_LENGTH,
  generateSecret,
  hashSecret,
  verifySecret,
} from "../src/secrets.ts";

test("alphabet has 51 unique characters without look-alikes", () => {
  assert.equal(new Set(SECRET_ALPHABET).size, 51);
  assert.equal(SECRET_ALPHABET.length, 51);
  for (const c of "01OIlijortf") assert.ok(!SECRET_ALPHABET.includes(c));
});

test("generated secret has the right length and alphabet", () => {
  const secret = generateSecret();
  assert.equal(secret.length, SECRET_LENGTH);
  for (const c of secret) assert.ok(SECRET_ALPHABET.includes(c));
});

test("two secrets differ", () => {
  assert.notEqual(generateSecret(), generateSecret());
});

test("hash is 64 hex characters and verifies", () => {
  const secret = generateSecret();
  const hash = hashSecret(secret);
  assert.match(hash, /^[0-9a-f]{64}$/);
  assert.equal(verifySecret(secret, hash), true);
  assert.equal(verifySecret(secret + "x", hash), false);
  assert.equal(verifySecret(secret, "not-hex"), false);
});
