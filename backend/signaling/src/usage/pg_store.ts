import { query } from "../db/pool.js";
import type { UsageStore } from "./meter.js";

export const pgUsageStore: UsageStore = {
  async load(userId, day) {
    const result = await query<{
      user_day_ms: string;
      user_month_ms: string;
      service_month_ms: string;
      service_month_chars: string;
      service_day_ms: string;
      service_day_chars: string;
      user_lifetime_ms: string;
      premium_until_ms: string | null;
    }>(
      `SELECT
         COALESCE(SUM(audio_ms) FILTER (WHERE user_id = $1 AND day = $2::date), 0) AS user_day_ms,
         COALESCE(SUM(audio_ms) FILTER (WHERE user_id = $1), 0) AS user_month_ms,
         COALESCE(SUM(audio_ms), 0) AS service_month_ms,
         COALESCE(SUM(tts_chars), 0) AS service_month_chars,
         COALESCE(SUM(audio_ms) FILTER (WHERE day = $2::date), 0) AS service_day_ms,
         COALESCE(SUM(tts_chars) FILTER (WHERE day = $2::date), 0) AS service_day_chars,
         (SELECT COALESCE(SUM(audio_ms), 0) FROM usage_daily WHERE user_id = $1) AS user_lifetime_ms,
         (SELECT CASE WHEN plan = 'premium' THEN COALESCE(EXTRACT(EPOCH FROM plan_until) * 1000, 'Infinity'::float8) END
            FROM users WHERE id::text = $1) AS premium_until_ms
       FROM usage_daily
       WHERE day >= date_trunc('month', $2::date) AND day <= $2::date`,
      [userId, day],
    );
    const row = result.rows[0];
    return {
      userDayMs: Number(row.user_day_ms),
      userMonthMs: Number(row.user_month_ms),
      userLifetimeMs: Number(row.user_lifetime_ms),
      premiumUntilMs: row.premium_until_ms === null ? 0 : Number(row.premium_until_ms),
      serviceMonthMs: Number(row.service_month_ms),
      serviceMonthChars: Number(row.service_month_chars),
      serviceDayMs: Number(row.service_day_ms),
      serviceDayChars: Number(row.service_day_chars),
    };
  },
  async add(userId, day, audioMs, ttsChars) {
    await query(
      `INSERT INTO usage_daily (user_id, day, audio_ms, tts_chars)
       VALUES ($1, $2::date, $3, $4)
       ON CONFLICT (user_id, day)
       DO UPDATE SET audio_ms = usage_daily.audio_ms + EXCLUDED.audio_ms,
                     tts_chars = usage_daily.tts_chars + EXCLUDED.tts_chars`,
      [userId, day, audioMs, ttsChars],
    );
  },
};
