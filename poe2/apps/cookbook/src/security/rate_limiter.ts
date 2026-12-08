// SPDX-License-Identifier: GPL-3.0-only
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const DEFAULT_MAX_TRACKED_IPS = 5_000;
const DEFAULT_POST_IP_HOURLY_LIMIT = 30;
const DEFAULT_POST_GLOBAL_HOURLY_LIMIT = 120;

export type RateLimitScope =
  | "ip_hourly"
  | "ip_daily"
  | "global_hourly"
  | "post_ip_hourly"
  | "post_global_hourly";

export type RateLimitDecision =
  | { readonly allowed: true }
  | {
      readonly allowed: false;
      readonly scope: RateLimitScope;
      readonly retryAfterSec: number;
    };

export interface SubmissionRateLimiterOptions {
  readonly ipHourlyLimit: number;
  readonly ipDailyLimit: number;
  readonly globalHourlyLimit: number;
  readonly postIpHourlyLimit?: number | undefined;
  readonly postGlobalHourlyLimit?: number | undefined;
  readonly maxTrackedIps?: number | undefined;
  readonly now?: (() => number) | undefined;
}

function pruneSortedTimestamps(list: number[], cutoffMs: number): number[] {
  let firstValid = 0;
  while (firstValid < list.length) {
    const ts = list[firstValid];
    if (ts !== undefined && ts > cutoffMs) {
      break;
    }
    firstValid += 1;
  }
  return firstValid === 0 ? list : list.slice(firstValid);
}

function computeRetryAfterSec(oldestTs: number | undefined, windowMs: number, now: number): number {
  if (oldestTs === undefined) {
    return 60;
  }
  const waitMs = oldestTs + windowMs - now;
  return Math.max(1, Math.ceil(waitMs / 1_000));
}

/**
 * Bounded-memory sliding-window rate limiter enforcing:
 * 1. Coarse pre-validation POST attempts: per-IP hourly (default 30/h) & global hourly (default 120/h)
 * 2. Accepted submissions: per-IP hourly (default 5/h), per-IP daily (default 15/day),
 *    and site-wide global hourly circuit breaker (default 30/h)
 */
export class SubmissionRateLimiter {
  private readonly ipHourlyLimit: number;
  private readonly ipDailyLimit: number;
  private readonly globalHourlyLimit: number;
  private readonly postIpHourlyLimit: number;
  private readonly postGlobalHourlyLimit: number;
  private readonly maxTrackedIps: number;
  private readonly now: () => number;

  /** clientIp -> sorted accepted submission timestamps within last 24h. */
  private readonly ipBuckets = new Map<string, number[]>();
  /** Site-wide sorted accepted submission timestamps within last 1h. */
  private globalHourly: number[] = [];
  private opsSinceFullSweep = 0;

  /** clientIp -> sorted pre-validation POST attempt timestamps within last 1h. */
  private readonly postIpBuckets = new Map<string, number[]>();
  /** Site-wide sorted pre-validation POST attempt timestamps within last 1h. */
  private postGlobalHourly: number[] = [];
  private postOpsSinceFullSweep = 0;

  constructor(options: SubmissionRateLimiterOptions) {
    this.ipHourlyLimit = Math.max(1, options.ipHourlyLimit);
    this.ipDailyLimit = Math.max(1, options.ipDailyLimit);
    this.globalHourlyLimit = Math.max(1, options.globalHourlyLimit);
    this.postIpHourlyLimit = Math.max(1, options.postIpHourlyLimit ?? DEFAULT_POST_IP_HOURLY_LIMIT);
    this.postGlobalHourlyLimit = Math.max(
      1,
      options.postGlobalHourlyLimit ?? DEFAULT_POST_GLOBAL_HOURLY_LIMIT,
    );
    this.maxTrackedIps = Math.max(32, options.maxTrackedIps ?? DEFAULT_MAX_TRACKED_IPS);
    this.now = options.now ?? (() => Date.now());
  }

  private sweepIfNeeded(currentNow: number): void {
    this.opsSinceFullSweep += 1;
    const dayCutoff = currentNow - DAY_MS;

    if (this.opsSinceFullSweep >= 128 || this.ipBuckets.size > this.maxTrackedIps) {
      this.opsSinceFullSweep = 0;
      for (const [ip, list] of this.ipBuckets) {
        const trimmed = pruneSortedTimestamps(list, dayCutoff);
        if (trimmed.length === 0) {
          this.ipBuckets.delete(ip);
        } else if (trimmed.length !== list.length) {
          this.ipBuckets.set(ip, trimmed);
        }
      }
    }

    while (this.ipBuckets.size > this.maxTrackedIps) {
      const oldestIp = this.ipBuckets.keys().next().value;
      if (oldestIp === undefined) {
        break;
      }
      this.ipBuckets.delete(oldestIp);
    }
  }

  /**
   * Atomically checks all three sliding-window limits and records the hit if allowed.
   * Synchronous so concurrent HTTP requests cannot race past limits.
   */
  tryConsume(clientIp: string): RateLimitDecision {
    const currentNow = this.now();
    const hourCutoff = currentNow - HOUR_MS;
    const dayCutoff = currentNow - DAY_MS;

    this.globalHourly = pruneSortedTimestamps(this.globalHourly, hourCutoff);
    const existing = this.ipBuckets.get(clientIp);
    const dailyList = existing !== undefined ? pruneSortedTimestamps(existing, dayCutoff) : [];
    const hourlyList = pruneSortedTimestamps(dailyList, hourCutoff);

    if (hourlyList.length >= this.ipHourlyLimit) {
      if (dailyList.length > 0) {
        this.ipBuckets.set(clientIp, dailyList);
      }
      return {
        allowed: false,
        scope: "ip_hourly",
        retryAfterSec: computeRetryAfterSec(hourlyList[0], HOUR_MS, currentNow),
      };
    }

    if (dailyList.length >= this.ipDailyLimit) {
      this.ipBuckets.set(clientIp, dailyList);
      return {
        allowed: false,
        scope: "ip_daily",
        retryAfterSec: computeRetryAfterSec(dailyList[0], DAY_MS, currentNow),
      };
    }

    if (this.globalHourly.length >= this.globalHourlyLimit) {
      if (dailyList.length > 0) {
        this.ipBuckets.set(clientIp, dailyList);
      }
      return {
        allowed: false,
        scope: "global_hourly",
        retryAfterSec: computeRetryAfterSec(this.globalHourly[0], HOUR_MS, currentNow),
      };
    }

    dailyList.push(currentNow);
    // Refresh insertion order for LRU-like eviction under high IP churn.
    this.ipBuckets.delete(clientIp);
    this.ipBuckets.set(clientIp, dailyList);
    this.globalHourly.push(currentNow);
    this.sweepIfNeeded(currentNow);

    return { allowed: true };
  }

  private sweepPostBucketsIfNeeded(currentNow: number): void {
    this.postOpsSinceFullSweep += 1;
    const hourCutoff = currentNow - HOUR_MS;

    if (this.postOpsSinceFullSweep >= 128 || this.postIpBuckets.size > this.maxTrackedIps) {
      this.postOpsSinceFullSweep = 0;
      for (const [ip, list] of this.postIpBuckets) {
        const trimmed = pruneSortedTimestamps(list, hourCutoff);
        if (trimmed.length === 0) {
          this.postIpBuckets.delete(ip);
        } else if (trimmed.length !== list.length) {
          this.postIpBuckets.set(ip, trimmed);
        }
      }
    }

    while (this.postIpBuckets.size > this.maxTrackedIps) {
      const oldestIp = this.postIpBuckets.keys().next().value;
      if (oldestIp === undefined) {
        break;
      }
      this.postIpBuckets.delete(oldestIp);
    }
  }

  /**
   * Coarse pre-validation POST rate limit checked before reading request bodies or validating fields.
   * Synchronous so concurrent invalid-POST floods cannot race past limits.
   */
  tryConsumePostAttempt(clientIp: string): RateLimitDecision {
    const currentNow = this.now();
    const hourCutoff = currentNow - HOUR_MS;

    this.postGlobalHourly = pruneSortedTimestamps(this.postGlobalHourly, hourCutoff);
    const existing = this.postIpBuckets.get(clientIp);
    const ipHourlyList = existing !== undefined ? pruneSortedTimestamps(existing, hourCutoff) : [];

    if (ipHourlyList.length >= this.postIpHourlyLimit) {
      this.postIpBuckets.set(clientIp, ipHourlyList);
      return {
        allowed: false,
        scope: "post_ip_hourly",
        retryAfterSec: computeRetryAfterSec(ipHourlyList[0], HOUR_MS, currentNow),
      };
    }

    if (this.postGlobalHourly.length >= this.postGlobalHourlyLimit) {
      if (ipHourlyList.length > 0) {
        this.postIpBuckets.set(clientIp, ipHourlyList);
      }
      return {
        allowed: false,
        scope: "post_global_hourly",
        retryAfterSec: computeRetryAfterSec(this.postGlobalHourly[0], HOUR_MS, currentNow),
      };
    }

    ipHourlyList.push(currentNow);
    this.postIpBuckets.delete(clientIp);
    this.postIpBuckets.set(clientIp, ipHourlyList);
    this.postGlobalHourly.push(currentNow);
    this.sweepPostBucketsIfNeeded(currentNow);

    return { allowed: true };
  }

  get trackedIpCount(): number {
    return this.ipBuckets.size;
  }

  get trackedPostIpCount(): number {
    return this.postIpBuckets.size;
  }
}
