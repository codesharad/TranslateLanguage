/**
 * Usage limits for paid speech services.
 *
 * Speech-to-text is billed on the audio sent to it, so the meter counts the microphone audio
 * forwarded for each user. Translated text spoken aloud is billed per character (voice and
 * translation) and is counted for the whole service. A limit of 0 means "no limit".
 *
 * Besides per-user and free-tier limits, one monthly dollar budget caps the estimated spend.
 * A share of that budget is kept for people who are still on their first free minutes, so a few
 * heavy users cannot use up the month before newcomers get to try the app. A daily dollar
 * ceiling stops one busy day from eating the whole month.
 *
 * Counters live in memory and are written to the store in the background. This assumes one
 * signaling server. Days and months are UTC.
 */

export interface Limits {
  userDailyMs: number;
  userMonthlyMs: number;
  /** Per-user limits for premium plan members; 0 = no limit. */
  premiumDailyMs: number;
  premiumMonthlyMs: number;
  /** Free-tier ceilings (minutes of audio and spoken characters). Use 0 on a paid plan. */
  serviceMonthlyMs: number;
  serviceMonthlyChars: number;
  /** Estimated monthly spend that must not be passed. */
  budgetUsd: number;
  /** Estimated spend allowed in one day. */
  serviceDailyUsd: number;
  /** Share of the budget (0 to 1) kept for people still within their first free minutes. */
  newUserReserve: number;
  /** Lifetime audio that counts as a person's "first free minutes". */
  welcomeMs: number;
  /** Prices used to estimate spend. */
  sttUsdPerHour: number;
  spokenUsdPerMChars: number;
}

export interface StoredUsage {
  userDayMs: number;
  userMonthMs: number;
  userLifetimeMs: number;
  /** 0 = free plan, Infinity = premium with no end date, otherwise the time premium ends (epoch ms). */
  premiumUntilMs: number;
  serviceMonthMs: number;
  serviceMonthChars: number;
  serviceDayMs: number;
  serviceDayChars: number;
}

export interface UsageStore {
  load(userId: string, day: string): Promise<StoredUsage>;
  add(userId: string, day: string, audioMs: number, ttsChars: number): Promise<void>;
}

export type Blocked = "user_day" | "user_month" | "service_month" | "service_day" | "reserve";

interface UserCounter {
  day: string;
  dayMs: number;
  monthMs: number;
  lifetimeMs: number;
  premiumUntilMs: number;
}

interface ServiceCounter {
  month: string;
  ms: number;
  chars: number;
  day: string;
  dayMs: number;
  dayChars: number;
}

export class UsageMeter {
  private readonly users = new Map<string, UserCounter>();
  private service: ServiceCounter | null = null;
  private pending = new Map<string, { userId: string; day: string; ms: number; chars: number }>();

  constructor(
    private readonly limits: Limits,
    private readonly store: UsageStore,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** Read what this user and the service have already used. Call before check() or add. */
  async open(userId: string): Promise<void> {
    if (this.users.has(userId) && this.service) return;
    const day = this.today();
    const stored = await this.store.load(userId, day);
    if (!this.users.has(userId)) {
      this.users.set(userId, {
        day,
        dayMs: stored.userDayMs,
        monthMs: stored.userMonthMs,
        lifetimeMs: stored.userLifetimeMs,
        premiumUntilMs: stored.premiumUntilMs,
      });
    }
    this.service ??= {
      month: day.slice(0, 7),
      ms: stored.serviceMonthMs,
      chars: stored.serviceMonthChars,
      day,
      dayMs: stored.serviceDayMs,
      dayChars: stored.serviceDayChars,
    };
  }

  check(userId: string): Blocked | null {
    const user = this.user(userId);
    const service = this.serviceNow();
    const over = (used: number, limit: number) => limit > 0 && used >= limit;
    const monthSpend = this.spend(service.ms, service.chars);

    const premium = user.premiumUntilMs > this.now().getTime();

    // Free-tier ceilings are real service limits, so they stop everyone.
    if (over(service.ms, this.limits.serviceMonthlyMs)) return "service_month";
    if (over(service.chars, this.limits.serviceMonthlyChars)) return "service_month";
    if (premium) {
      // Paying members are not held back by the free-call budget, only by their own plan limits.
      if (over(user.monthMs, this.limits.premiumMonthlyMs)) return "user_month";
      if (over(user.dayMs, this.limits.premiumDailyMs)) return "user_day";
      return null;
    }
    if (over(monthSpend, this.limits.budgetUsd)) return "service_month";
    if (over(this.spend(service.dayMs, service.dayChars), this.limits.serviceDailyUsd)) return "service_day";
    if (
      this.limits.budgetUsd > 0 &&
      this.limits.newUserReserve > 0 &&
      monthSpend >= this.limits.budgetUsd * (1 - this.limits.newUserReserve) &&
      user.lifetimeMs >= this.limits.welcomeMs
    ) {
      return "reserve";
    }
    if (over(user.monthMs, this.limits.userMonthlyMs)) return "user_month";
    if (over(user.dayMs, this.limits.userDailyMs)) return "user_day";
    return null;
  }

  /** What a person can see about their own allowance. Call open() first. */
  snapshot(userId: string): {
    plan: "free" | "premium";
    dayUsedMs: number;
    dayLimitMs: number;
    monthUsedMs: number;
    monthLimitMs: number;
  } {
    const user = this.user(userId);
    const premium = this.isPremium(userId);
    return {
      plan: premium ? "premium" : "free",
      dayUsedMs: user.dayMs,
      dayLimitMs: premium ? this.limits.premiumDailyMs : this.limits.userDailyMs,
      monthUsedMs: user.monthMs,
      monthLimitMs: premium ? this.limits.premiumMonthlyMs : this.limits.userMonthlyMs,
    };
  }

  /** True while the user has an active premium plan. */
  isPremium(userId: string): boolean {
    return this.user(userId).premiumUntilMs > this.now().getTime();
  }

  /** Apply a plan change right away (0 = free, Infinity = premium without end date). */
  setPremiumUntil(userId: string, untilMs: number): void {
    const user = this.users.get(userId);
    if (user) user.premiumUntilMs = untilMs;
  }

  /** Estimated spend so far this month, in dollars. */
  monthSpendUsd(): number {
    const service = this.serviceNow();
    return this.spend(service.ms, service.chars);
  }

  addAudio(userId: string, ms: number): void {
    const user = this.user(userId);
    user.dayMs += ms;
    user.monthMs += ms;
    user.lifetimeMs += ms;
    const service = this.serviceNow();
    service.ms += ms;
    service.dayMs += ms;
    this.queue(userId, ms, 0);
  }

  addSpokenText(userId: string, chars: number): void {
    const service = this.serviceNow();
    service.chars += chars;
    service.dayChars += chars;
    this.queue(userId, 0, chars);
  }

  async flush(): Promise<void> {
    const batch = this.pending;
    this.pending = new Map();
    for (const [key, item] of batch) {
      try {
        await this.store.add(item.userId, item.day, Math.round(item.ms), item.chars);
      } catch (err) {
        console.warn("[usage] save failed, will retry", err);
        const later = this.pending.get(key);
        if (later) {
          later.ms += item.ms;
          later.chars += item.chars;
        } else {
          this.pending.set(key, item);
        }
      }
    }
  }

  private spend(ms: number, chars: number): number {
    return (ms / 3_600_000) * this.limits.sttUsdPerHour + (chars / 1_000_000) * this.limits.spokenUsdPerMChars;
  }

  private queue(userId: string, ms: number, chars: number): void {
    const day = this.today();
    const key = `${userId}|${day}`;
    const item = this.pending.get(key) ?? { userId, day, ms: 0, chars: 0 };
    item.ms += ms;
    item.chars += chars;
    this.pending.set(key, item);
  }

  private today(): string {
    return this.now().toISOString().slice(0, 10);
  }

  private user(userId: string): UserCounter {
    const user = this.users.get(userId);
    if (!user) throw new Error("usage not opened for user");
    const day = this.today();
    if (user.day !== day) {
      if (user.day.slice(0, 7) !== day.slice(0, 7)) user.monthMs = 0;
      user.day = day;
      user.dayMs = 0;
    }
    return user;
  }

  private serviceNow(): ServiceCounter {
    if (!this.service) throw new Error("usage not opened");
    const day = this.today();
    const month = day.slice(0, 7);
    if (this.service.month !== month) {
      this.service = { month, ms: 0, chars: 0, day, dayMs: 0, dayChars: 0 };
    } else if (this.service.day !== day) {
      this.service.day = day;
      this.service.dayMs = 0;
      this.service.dayChars = 0;
    }
    return this.service;
  }
}
