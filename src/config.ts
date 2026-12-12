import { isValidHostname } from "./hostname.ts";

const PREFIX = "SMTP_RELAY_";
const LOG_LEVELS = ["debug", "info", "warn", "error"] as const;
const LOG_RECIPIENTS = ["domains", "full", "none"] as const;

export type LogLevel = (typeof LOG_LEVELS)[number];
export type LogRecipients = (typeof LOG_RECIPIENTS)[number];

export interface Config {
  hostname: string;
  listenAddress: string;
  portImplicitTls: number;
  portStarttls: number;
  dbPath: string;
  tlsCertDir: string;
  logLevel: LogLevel;
  logRecipients: LogRecipients;
  dayTimezone: string;
  maxUpstreamSessions: number;
  // Used for clients that have no value of their own.
  defaults: {
    maxMessageBytes: number;
    maxRecipients: number;
    perMinute: number;
    perDay: number | null; // null = unlimited
  };
}

export class ConfigError extends Error {}

type Env = Record<string, string | undefined>;

function invalid(name: string, reason: string): ConfigError {
  return new ConfigError(`${PREFIX}${name}: ${reason}`);
}

function read(env: Env, name: string): string | undefined {
  const value = env[PREFIX + name]?.trim();
  return value === "" ? undefined : value;
}

function readString(env: Env, name: string, fallback: string): string {
  return read(env, name) ?? fallback;
}

function readInt(env: Env, name: string, fallback: number, min: number, max: number): number {
  const raw = read(env, name);
  if (raw === undefined) return fallback;
  if (!/^\d+$/.test(raw)) throw invalid(name, "must be a whole number");
  const value = Number(raw);
  if (value < min || value > max) throw invalid(name, `must be between ${min} and ${max}`);
  return value;
}

function readEnum<T extends string>(env: Env, name: string, allowed: readonly T[], fallback: T): T {
  const raw = read(env, name);
  if (raw === undefined) return fallback;
  const match = allowed.find((value) => value === raw);
  if (match === undefined) {
    throw invalid(name, `must be one of: ${allowed.join(", ")}`);
  }
  return match;
}

function isValidTimezone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone });
    return true;
  } catch {
    return false;
  }
}

export function loadConfig(env: Env = process.env): Config {
  const hostname = read(env, "HOSTNAME")?.toLowerCase();
  if (hostname === undefined) throw invalid("HOSTNAME", "is required");
  if (!isValidHostname(hostname)) throw invalid("HOSTNAME", "is not a valid hostname");

  const portImplicitTls = readInt(env, "PORT_IMPLICIT_TLS", 4465, 1, 65535);
  const portStarttls = readInt(env, "PORT_STARTTLS", 4587, 1, 65535);
  if (portImplicitTls === portStarttls) {
    throw invalid("PORT_STARTTLS", "must differ from PORT_IMPLICIT_TLS");
  }

  const dayTimezone = readString(env, "DAY_TIMEZONE", "UTC");
  if (!isValidTimezone(dayTimezone)) {
    throw invalid("DAY_TIMEZONE", "is not a valid time zone");
  }

  const perDay =
    read(env, "DEFAULT_PER_DAY") === undefined
      ? null
      : readInt(env, "DEFAULT_PER_DAY", 0, 1, 1_000_000);

  return {
    hostname,
    listenAddress: readString(env, "LISTEN_ADDRESS", "0.0.0.0"),
    portImplicitTls,
    portStarttls,
    dbPath: readString(env, "DB_PATH", "smtp-relay.db"),
    tlsCertDir: readString(env, "TLS_CERT_DIR", "certs"),
    logLevel: readEnum(env, "LOG_LEVEL", LOG_LEVELS, "info"),
    logRecipients: readEnum(env, "LOG_RECIPIENTS", LOG_RECIPIENTS, "domains"),
    dayTimezone,
    maxUpstreamSessions: readInt(env, "MAX_UPSTREAM_SESSIONS", 10, 1, 1000),
    defaults: {
      maxMessageBytes: readInt(env, "DEFAULT_MAX_SIZE_MIB", 10, 1, 1024) * 1024 * 1024,
      maxRecipients: readInt(env, "DEFAULT_MAX_RECIPIENTS", 20, 1, 1000),
      perMinute: readInt(env, "DEFAULT_PER_MINUTE", 30, 1, 100_000),
      perDay,
    },
  };
}
