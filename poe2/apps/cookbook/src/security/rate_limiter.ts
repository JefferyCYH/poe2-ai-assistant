// SPDX-License-Identifier: GPL-3.0-only
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const DEFAULT_MAX_TRACKED_IPS = 5_000;
const DEFAULT_POST_IP_HOURLY_LIMIT = 30;
const DEFAULT_POST_GLOBAL_HOURLY_LIMIT = 120;
const DEFAULT_AGENT_HOURLY_LIMIT = 2;
const DEFAULT_AGENT_DAILY_LIMIT = 3;

export type RateLimitScope =
  | "ip_hourly"
  | "ip_daily"
  | "user_hourly"
  | "user_daily"
  | "global_hourly"
  | "post_ip_hourly"
  | "post_global_hourly"
  | "internal_post_user_hourly"
  | "internal_post_global_hourly";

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
  readonly agentHourlyLimit?: number | undefined;
  readonly agentDailyLimit?: number | undefined;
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
  private readonly agentHourlyLimit: number;
  private readonly agentDailyLimit: number;
  private readonly globalHourlyLimit: number;
  private readonly postIpHourlyLimit: number;
  private readonly postGlobalHourlyLimit: number;
  private readonly maxTrackedIps: number;
  private readonly now: () => number;

  /** clientIp -> sorted accepted submission timestamps within last 24h. */
  private readonly ipBuckets = new Map<string, number[]>();
  /** agent userId -> sorted accepted submission timestamps within last 24h. */
  private readonly userBuckets = new Map<string, number[]>();
  /** Site-wide sorted accepted submission timestamps within last 1h. */
  private globalHourly: number[] = [];
  private opsSinceFullSweep = 0;

  /** clientIp -> sorted pre-validation POST attempt timestamps within last 1h. */
  private readonly postIpBuckets = new Map<string, number[]>();
  /** Site-wide sorted pre-validation public POST attempt timestamps within last 1h. */
  private postGlobalHourly: number[] = [];
  private postOpsSinceFullSweep = 0;

  /** agent userId -> sorted pre-validation internal POST attempt timestamps within last 1h. */
  private readonly internalPostUserBuckets = new Map<string, number[]>();
  /** Separate internal pre-validation POST attempt timestamps within last 1h (isolated from public POST floods). */
  private internalPostGlobalHourly: number[] = [];
  private internalPostOpsSinceFullSweep = 0;

  constructor(options: SubmissionRateLimiterOptions) {
    this.ipHourlyLimit = Math.max(1, options.ipHourlyLimit);
    this.ipDailyLimit = Math.max(1, options.ipDailyLimit);
    this.agentHourlyLimit = Math.max(1, options.agentHourlyLimit ?? DEFAULT_AGENT_HOURLY_LIMIT);
    this.agentDailyLimit = Math.max(1, options.agentDailyLimit ?? DEFAULT_AGENT_DAILY_LIMIT);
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

    if (
      this.opsSinceFullSweep >= 128 ||
      this.ipBuckets.size > this.maxTrackedIps ||
      this.userBuckets.size > this.maxTrackedIps
    ) {
      this.opsSinceFullSweep = 0;
      for (const bucketMap of [this.ipBuckets, this.userBuckets]) {
        for (const [key, list] of bucketMap) {
          const trimmed = pruneSortedTimestamps(list, dayCutoff);
          if (trimmed.length === 0) {
            bucketMap.delete(key);
          } else if (trimmed.length !== list.length) {
            bucketMap.set(key, trimmed);
          }
        }
      }
    }

    for (const bucketMap of [this.ipBuckets, this.userBuckets]) {
      while (bucketMap.size > this.maxTrackedIps) {
        const oldestKey = bucketMap.keys().next().value;
        if (oldestKey === undefined) {
          break;
        }
        bucketMap.delete(oldestKey);
      }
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

  /**
   * Atomically checks per-user hourly/daily limits AND the shared site-wide global hourly
   * circuit breaker for authenticated MCP agent submissions.
   */
  tryConsumeAgentSubmission(userId: string): RateLimitDecision {
    const currentNow = this.now();
    const hourCutoff = currentNow - HOUR_MS;
    const dayCutoff = currentNow - DAY_MS;

    this.globalHourly = pruneSortedTimestamps(this.globalHourly, hourCutoff);
    const existing = this.userBuckets.get(userId);
    const dailyList = existing !== undefined ? pruneSortedTimestamps(existing, dayCutoff) : [];
    const hourlyList = pruneSortedTimestamps(dailyList, hourCutoff);

    if (hourlyList.length >= this.agentHourlyLimit) {
      if (dailyList.length > 0) {
        this.userBuckets.set(userId, dailyList);
      }
      return {
        allowed: false,
        scope: "user_hourly",
        retryAfterSec: computeRetryAfterSec(hourlyList[0], HOUR_MS, currentNow),
      };
    }

    if (dailyList.length >= this.agentDailyLimit) {
      this.userBuckets.set(userId, dailyList);
      return {
        allowed: false,
        scope: "user_daily",
        retryAfterSec: computeRetryAfterSec(dailyList[0], DAY_MS, currentNow),
      };
    }

    if (this.globalHourly.length >= this.globalHourlyLimit) {
      if (dailyList.length > 0) {
        this.userBuckets.set(userId, dailyList);
      }
      return {
        allowed: false,
        scope: "global_hourly",
        retryAfterSec: computeRetryAfterSec(this.globalHourly[0], HOUR_MS, currentNow),
      };
    }

    dailyList.push(currentNow);
    this.userBuckets.delete(userId);
    this.userBuckets.set(userId, dailyList);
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

  private sweepInternalPostBucketsIfNeeded(currentNow: number): void {
    this.internalPostOpsSinceFullSweep += 1;
    const hourCutoff = currentNow - HOUR_MS;

    if (
      this.internalPostOpsSinceFullSweep >= 128 ||
      this.internalPostUserBuckets.size > this.maxTrackedIps
    ) {
      this.internalPostOpsSinceFullSweep = 0;
      for (const [userId, list] of this.internalPostUserBuckets) {
        const trimmed = pruneSortedTimestamps(list, hourCutoff);
        if (trimmed.length === 0) {
          this.internalPostUserBuckets.delete(userId);
        } else if (trimmed.length !== list.length) {
          this.internalPostUserBuckets.set(userId, trimmed);
        }
      }
    }

    while (this.internalPostUserBuckets.size > this.maxTrackedIps) {
      const oldestUser = this.internalPostUserBuckets.keys().next().value;
      if (oldestUser === undefined) {
        break;
      }
      this.internalPostUserBuckets.delete(oldestUser);
    }
  }

  /**
   * Pre-validation POST throttle dedicated to authenticated `/internal/agent-submissions`.
   * Completely isolated from the public `postGlobalHourly` bucket so unauthenticated public
   * invalid-POST floods cannot starve internal MCP agent requests.
   */
  tryConsumeInternalPostAttempt(userId: string): RateLimitDecision {
    const currentNow = this.now();
    const hourCutoff = currentNow - HOUR_MS;

    this.internalPostGlobalHourly = pruneSortedTimestamps(
      this.internalPostGlobalHourly,
      hourCutoff,
    );
    const existing = this.internalPostUserBuckets.get(userId);
    const userHourlyList =
      existing !== undefined ? pruneSortedTimestamps(existing, hourCutoff) : [];

    if (userHourlyList.length >= this.postIpHourlyLimit) {
      this.internalPostUserBuckets.set(userId, userHourlyList);
      return {
        allowed: false,
        scope: "internal_post_user_hourly",
        retryAfterSec: computeRetryAfterSec(userHourlyList[0], HOUR_MS, currentNow),
      };
    }

    if (this.internalPostGlobalHourly.length >= this.postGlobalHourlyLimit) {
      if (userHourlyList.length > 0) {
        this.internalPostUserBuckets.set(userId, userHourlyList);
      }
      return {
        allowed: false,
        scope: "internal_post_global_hourly",
        retryAfterSec: computeRetryAfterSec(this.internalPostGlobalHourly[0], HOUR_MS, currentNow),
      };
    }

    userHourlyList.push(currentNow);
    this.internalPostUserBuckets.delete(userId);
    this.internalPostUserBuckets.set(userId, userHourlyList);
    this.internalPostGlobalHourly.push(currentNow);
    this.sweepInternalPostBucketsIfNeeded(currentNow);

    return { allowed: true };
  }

  get trackedIpCount(): number {
    return this.ipBuckets.size;
  }

  get trackedPostIpCount(): number {
    return this.postIpBuckets.size;
  }
}
