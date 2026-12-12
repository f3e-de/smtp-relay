export interface Header {
  name: string;
  value: string; // unfolded, leading whitespace removed
}

export type HeadersResult = { ok: true; headers: Header[] } | { ok: false; reason: string };

export const MAX_HEADER_BYTES = 64 * 1024;
const MAX_LINE_LENGTH = 998;
const HEADER_LINE = /^([\x21-\x39\x3b-\x7e]+):(.*)$/;

const fail = (reason: string): HeadersResult => ({ ok: false, reason });

// Parses the header block of a complete message (CRLF line endings).
// Only the structure is checked; the body is never looked at.
export function parseHeaders(message: Buffer): HeadersResult {
  let block: Buffer;
  if (message.subarray(0, 2).toString("latin1") === "\r\n") {
    block = Buffer.alloc(0); // message starts with an empty line: no headers
  } else {
    const end = message.indexOf("\r\n\r\n");
    block = end === -1 ? message : message.subarray(0, end + 2);
  }
  if (block.length > MAX_HEADER_BYTES) return fail("header block too large");

  // latin1 maps every byte to one character, so lengths below are byte lengths.
  let text = block.toString("latin1");
  if (text.endsWith("\r\n")) text = text.slice(0, -2);
  const lines = text === "" ? [] : text.split("\r\n");

  const headers: Header[] = [];
  for (const line of lines) {
    if (line.length > MAX_LINE_LENGTH) return fail("header line too long");
    if (/[\0\r\n]/.test(line)) return fail("header contains NUL or a bare CR/LF");

    if (line.startsWith(" ") || line.startsWith("\t")) {
      const last = headers.at(-1);
      if (last === undefined) return fail("header block starts with a continuation line");
      last.value += line; // unfolding: only the CRLF is removed
      continue;
    }
    const match = HEADER_LINE.exec(line);
    if (match === null) return fail("malformed header line");
    headers.push({ name: match[1] as string, value: (match[2] as string).trimStart() });
  }
  return { ok: true, headers };
}

export function findHeaders(headers: readonly Header[], name: string): Header[] {
  const wanted = name.toLowerCase();
  return headers.filter((header) => header.name.toLowerCase() === wanted);
}
