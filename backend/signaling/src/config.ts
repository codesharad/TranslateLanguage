import fs from "node:fs";

function orchestratorUrl(): string {
  const explicit = process.env.ORCHESTRATOR_WS_URL;
  if (explicit) return explicit;
  const hostport = process.env.ORCHESTRATOR_HOSTPORT;
  if (hostport) return `ws://${hostport}/v1/media`;
  return "ws://127.0.0.1:8090/v1/media";
}

/** Whole number from the environment; 0 switches a limit off. */
function limit(name: string, fallback: number): number {
  const raw = process.env[name];
  const value = raw === undefined || raw === "" ? fallback : Number(raw);
  if (!Number.isFinite(value) || value < 0) throw new Error(`${name} must be 0 or a positive number`);
  return value;
}

/** Sign-in tokens are only as safe as this secret, so never run with a guessable one. */
function jwtSecret(): string {
  const secret = process.env.JWT_SECRET ?? "";
  if (secret.length < 32 || /change-me|dev-only/i.test(secret)) {
    throw new Error("JWT_SECRET must be set to a random value of at least 32 characters");
  }
  return secret;
}

export const config = {
  limits: {
    userDailyMs: limit("LIMIT_USER_DAILY_MIN", 5) * 60_000,
    userMonthlyMs: limit("LIMIT_USER_MONTHLY_MIN", 20) * 60_000,
    // Premium plan: about $0.05 per call minute, so 300 minutes costs roughly $15.
    premiumDailyMs: limit("LIMIT_PREMIUM_DAILY_MIN", 30) * 60_000,
    premiumMonthlyMs: limit("LIMIT_PREMIUM_MONTHLY_MIN", 300) * 60_000,
    // Free speech-to-text is 5 hours (300 minutes) a month; stop a little before it.
    serviceMonthlyMs: limit("LIMIT_SERVICE_MONTHLY_MIN", 290) * 60_000,
    // Free text-to-speech is 500,000 characters a month.
    serviceMonthlyChars: limit("LIMIT_SERVICE_MONTHLY_TTS_CHARS", 480_000),
    // Dollar budget: estimated spend that must not be passed in a month, and in one day.
    budgetUsd: limit("MONTHLY_BUDGET_USD", 10),
    serviceDailyUsd: limit("LIMIT_SERVICE_DAILY_USD", 1.5),
    // Share of the budget kept for people still within their first free minutes.
    newUserReserve: Math.min(limit("LIMIT_NEW_USER_RESERVE_PCT", 30), 100) / 100,
    welcomeMs: limit("LIMIT_WELCOME_MIN", 10) * 60_000,
    // Prices used for the estimate: speech-to-text per audio hour, voice plus translation per million characters.
    sttUsdPerHour: limit("COST_STT_USD_PER_HOUR", 1),
    spokenUsdPerMChars: limit("COST_SPOKEN_USD_PER_M_CHARS", 26),
  },
  adminApiKey: process.env.ADMIN_API_KEY ?? "",
  maxMediaStreams: limit("LIMIT_MEDIA_STREAMS", 6),
  port: Number(process.env.PORT ?? process.env.SIGNALING_PORT ?? 8080),
  host: process.env.HOST ?? "0.0.0.0",
  jwtSecret: jwtSecret(),
  jwtTtlSec: Number(process.env.JWT_TTL_SEC ?? 60 * 60 * 24 * 14),
  databaseUrl:
    process.env.DATABASE_URL ?? "postgres://translate:translate@127.0.0.1:5432/translate",
  orchestratorWs: orchestratorUrl(),
  publicBaseUrl: process.env.PUBLIC_BASE_URL ?? "http://127.0.0.1:8080",
  otpTtlSec: Number(process.env.OTP_TTL_SEC ?? 300),
  twilio: {
    accountSid: process.env.TWILIO_ACCOUNT_SID ?? "",
    authToken: process.env.TWILIO_AUTH_TOKEN ?? "",
    verifyServiceSid: process.env.TWILIO_VERIFY_SERVICE_SID ?? "",
    from: process.env.TWILIO_FROM ?? "",
  },
  apns: {
    keyPath: process.env.APNS_KEY_PATH ?? "",
    keyId: process.env.APNS_KEY_ID ?? "",
    teamId: process.env.APNS_TEAM_ID ?? "",
    bundleId: process.env.APNS_BUNDLE_ID ?? "com.translatelanguage.app",
    production: process.env.APNS_PRODUCTION === "true",
  },
  fcm: {
    projectId: process.env.FCM_PROJECT_ID ?? "",
    clientEmail: process.env.FCM_CLIENT_EMAIL ?? "",
    privateKey: (process.env.FCM_PRIVATE_KEY ?? "").replace(/\\n/g, "\n"),
  },
};

export function readApnsKey(): string | null {
  if (!config.apns.keyPath) return null;
  try {
    return fs.readFileSync(config.apns.keyPath, "utf8");
  } catch {
    return null;
  }
}
