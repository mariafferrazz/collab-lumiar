type RateLimitState = { count: number; resetAt: number };

export class FixedWindowRateLimiter {
  private readonly entries = new Map<string, RateLimitState>();

  constructor(
    private readonly maximum: number,
    private readonly windowMilliseconds: number,
    private readonly maximumKeys = 2_000,
  ) {}

  allow(key: string, now = Date.now()): boolean {
    const current = this.entries.get(key);
    if (!current || current.resetAt <= now) {
      if (this.entries.size >= this.maximumKeys) this.prune(now);
      this.entries.set(key, {
        count: 1,
        resetAt: now + this.windowMilliseconds,
      });
      return true;
    }
    if (current.count >= this.maximum) return false;
    current.count += 1;
    return true;
  }

  private prune(now: number) {
    for (const [key, value] of this.entries) {
      if (value.resetAt <= now || this.entries.size >= this.maximumKeys) {
        this.entries.delete(key);
      }
      if (this.entries.size < this.maximumKeys) break;
    }
  }
}
