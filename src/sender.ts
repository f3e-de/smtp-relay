import { type Address, matchesAny, parseMailbox } from "./address.ts";
import { findHeaders, parseHeaders } from "./headers.ts";

export type SenderResult =
  | { ok: true; from: Address }
  // malformed = broken message (554 5.6.0), denied = sender not allowed (550 5.7.1)
  | { ok: false; kind: "malformed" | "denied"; reason: string };

const malformed = (reason: string): SenderResult => ({ ok: false, kind: "malformed", reason });
const denied = (reason: string): SenderResult => ({ ok: false, kind: "denied", reason });

// Checks the headers of a complete message against the client's sender patterns:
// exactly one From (one plain mailbox) that matches, and a Sender header, if any,
// that matches too. Reply-To and display names are not restricted.
export function checkMessageSender(patterns: readonly string[], message: Buffer): SenderResult {
  const parsed = parseHeaders(message);
  if (!parsed.ok) return malformed(parsed.reason);

  const froms = findHeaders(parsed.headers, "from");
  const [fromHeader] = froms;
  if (froms.length !== 1 || fromHeader === undefined) {
    return malformed("message must have exactly one From header");
  }
  const from = parseMailbox(fromHeader.value);
  if (from === null) return malformed("From must be a single plain mailbox");
  if (!matchesAny(patterns, from)) return denied("From address is not allowed");

  const senders = findHeaders(parsed.headers, "sender");
  if (senders.length > 1) return malformed("message has more than one Sender header");
  const [senderHeader] = senders;
  if (senderHeader !== undefined) {
    const sender = parseMailbox(senderHeader.value);
    if (sender === null) return malformed("Sender must be a single plain mailbox");
    if (!matchesAny(patterns, sender)) return denied("Sender address is not allowed");
  }
  return { ok: true, from };
}
