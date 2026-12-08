export const MAX_QUEUE_ATTEMPTS = 5;
export const QUEUE_LEASE_MS = 15 * 60_000;

export function nextQueueAttemptAt(attemptNumber: number, now: Date): Date {
  const minutes = Math.min(360, 5 * 2 ** Math.max(0, attemptNumber - 1));
  return new Date(now.getTime() + minutes * 60_000);
}

export async function drainPersistentQueue<Job>(options: {
  reconcileStale(now: Date): Promise<number>;
  claim(now: Date): Promise<Job | null>;
  handle(job: Job, now: Date): Promise<boolean>;
  now?: Date;
  limit?: number;
}) {
  const now = options.now ?? new Date();
  const limit = Math.min(50, Math.max(1, options.limit ?? 10));
  const reconciled = await options.reconcileStale(now);
  let processed = 0;
  let succeeded = 0;

  while (processed < limit) {
    const job = await options.claim(now);
    if (!job) break;
    processed += 1;
    if (await options.handle(job, now)) succeeded += 1;
  }
  return { processed, succeeded, failed: processed - succeeded, reconciled };
}
