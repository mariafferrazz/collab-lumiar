import { renderTransactionalEmail } from "@/lib/notifications/templates";
import {
  type TransactionalEmailTransport,
  TransactionalEmailTransportError,
} from "@/lib/notifications/transport";
import type {
  TransactionalEmailAttemptOutcome,
  TransactionalEmailJob,
  TransactionalEmailMessage,
} from "@/lib/notifications/types";

const MAX_ATTEMPTS = 5;

export interface TransactionalEmailQueue {
  reconcileStale(now: Date): Promise<number>;
  claim(now: Date): Promise<TransactionalEmailJob | null>;
  complete(
    job: TransactionalEmailJob,
    outcome: TransactionalEmailAttemptOutcome,
  ): Promise<void>;
}

function retryAt(attemptNumber: number, now: Date): Date {
  const minutes = Math.min(360, 5 * 2 ** Math.max(0, attemptNumber - 1));
  return new Date(now.getTime() + minutes * 60_000);
}

function failureOutcome(
  error: unknown,
  job: TransactionalEmailJob,
  now: Date,
): TransactionalEmailAttemptOutcome {
  if (!(error instanceof TransactionalEmailTransportError)) {
    return {
      result: "permanent_failure",
      errorCode: "INVALID_NOTIFICATION_PAYLOAD",
    };
  }
  if (error.kind === "ambiguous") {
    return {
      result: "ambiguous",
      errorCode: error.code,
    };
  }
  if (error.kind === "temporary" && job.attemptNumber < MAX_ATTEMPTS) {
    return {
      result: "temporary_failure",
      errorCode: error.code,
      nextAttemptAt: retryAt(job.attemptNumber, now),
    };
  }
  return {
    result: "permanent_failure",
    errorCode: error.kind === "temporary" ? "RETRY_LIMIT_REACHED" : error.code,
  };
}

type NotificationDispatch =
  | {
      transport: TransactionalEmailTransport;
      prepareMessage?: (
        job: TransactionalEmailJob,
      ) => TransactionalEmailMessage;
      sendJob?: never;
    }
  | {
      sendJob: (
        job: TransactionalEmailJob,
      ) => Promise<{ providerMessageId: string }>;
      transport?: never;
      prepareMessage?: never;
    };

export async function processTransactionalEmailQueue(
  options: NotificationDispatch & {
    queue: TransactionalEmailQueue;
    now?: Date;
    limit?: number;
  },
): Promise<{
  processed: number;
  accepted: number;
  failed: number;
  reconciled: number;
}> {
  const now = options.now ?? new Date();
  const limit = Math.min(50, Math.max(1, options.limit ?? 10));
  const reconciled = await options.queue.reconcileStale(now);
  let processed = 0;
  let accepted = 0;
  let failed = 0;

  while (processed < limit) {
    const job = await options.queue.claim(now);
    if (!job) break;
    processed += 1;
    if (!options.sendJob && !options.prepareMessage && !job.recipientVerified) {
      await options.queue.complete(job, {
        result: "permanent_failure",
        errorCode: "RECIPIENT_NOT_VERIFIED",
      });
      failed += 1;
      continue;
    }
    let outcome: TransactionalEmailAttemptOutcome;
    try {
      const result = options.sendJob
        ? await options.sendJob(job)
        : await options.transport.send(
            options.prepareMessage?.(job) ?? {
              to: job.recipient,
              ...renderTransactionalEmail(job),
            },
            job.id,
          );
      outcome = {
        result: "accepted",
        providerMessageId: result.providerMessageId,
      };
    } catch (error) {
      outcome = failureOutcome(error, job, now);
    }
    // Se a gravação falhar após a chamada ao provedor, preserve "processing".
    // A próxima execução encaminha o item interrompido para reconciliação.
    await options.queue.complete(job, outcome);
    if (outcome.result === "accepted") accepted += 1;
    else failed += 1;
  }
  return { processed, accepted, failed, reconciled };
}
