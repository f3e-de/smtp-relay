import { createHash, randomInt, timingSafeEqual } from "node:crypto";

// 51 characters, no look-alikes (0 = 1 I l) and no thin letters (i j o r t f).
export const SECRET_ALPHABET =
  "23456789ABCDEFGHJKLMNPQRSTUVWXYZabcdeghkmnpqsuvwxyz";
export const SECRET_LENGTH = 24; // about 136 bits of entropy

export function generateSecret(): string {
  let secret = "";
  for (let i = 0; i < SECRET_LENGTH; i++) {
    // randomInt uses rejection sampling internally, so there is no modulo bias.
    secret += SECRET_ALPHABET.charAt(randomInt(SECRET_ALPHABET.length));
  }
  return secret;
}

export function hashSecret(secret: string): string {
  return createHash("sha256").update(secret, "utf8").digest("hex");
}

export function verifySecret(secret: string, storedHash: string): boolean {
  const actual = createHash("sha256").update(secret, "utf8").digest();
  const expected = Buffer.from(storedHash, "hex");
  if (actual.length !== expected.length) return false;
  return timingSafeEqual(actual, expected);
}
