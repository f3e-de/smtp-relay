import type { LogLevel } from "./config.ts";

const RANK: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

export type Fields = Record<string, unknown>;
export type LogFn = (event: string, fields?: Fields) => void;

export interface Logger {
  debug: LogFn;
  info: LogFn;
  warn: LogFn;
  error: LogFn;
  // Returns a logger that adds the given fields to every entry.
  child(fields: Fields): Logger;
}

function replacer(_key: string, value: unknown): unknown {
  if (value instanceof Error) {
    return { name: value.name, message: value.message };
  }
  if (typeof value === "bigint") return value.toString();
  return value;
}

export function createLogger(
  level: LogLevel,
  write: (line: string) => void = (line) => {
    process.stdout.write(line + "\n");
  },
  bound: Fields = {},
): Logger {
  const threshold = RANK[level];

  const emit =
    (entryLevel: LogLevel): LogFn =>
    (event, fields) => {
      if (RANK[entryLevel] < threshold) return;
      const time = new Date().toISOString();
      const entry: Fields = { time, level: entryLevel, event, ...bound, ...fields };
      // The fixed keys always win, assigning keeps their position at the front.
      entry.time = time;
      entry.level = entryLevel;
      entry.event = event;
      write(JSON.stringify(entry, replacer));
    };

  return {
    debug: emit("debug"),
    info: emit("info"),
    warn: emit("warn"),
    error: emit("error"),
    child: (fields: Fields) => createLogger(level, write, { ...bound, ...fields }),
  };
}
