import { renderTransactionalEmail } from "@/lib/notifications/templates";
import {
  type TransactionalEmailTransport,
  TransactionalEmailTransportError,
} from "@/lib/notifications/transport";
import type {
  EmailDeliveryJob,
  NotificationAttempt,
  TransactionalEmailAttemptOutcome,
  TransactionalEmailJob,
  TransactionalEmailMessage,
} from "@/lib/notifications/types";
import {
  drainPersistentQueue,
  MAX_QUEUE_ATTEMPTS,
  nextQueueAttemptAt,
} from "@/lib/queues/processor";

export interface TransactionalEmailQueue<
  Job extends EmailDeliveryJob = TransactionalEmailJob,
> {
  reconcileStale(now: Date): Promise<number>;
  claim(now: Date): Promise<Job | null>;
  complete(job: Job, outcome: TransactionalEmailAttemptOutcome): Promise<void>;
}

function failureOutcome(
  error: unknown,
  job: NotificationAttempt,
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
  if (error.kind === "temporary" && job.attemptNumber < MAX_QUEUE_ATTEMPTS) {
    return {
      result: "temporary_failure",
      errorCode: error.code,
      nextAttemptAt: nextQueueAttemptAt(job.attemptNumber, now),
    };
  }
  return {
    result: "permanent_failure",
    errorCode: error.kind === "temporary" ? "RETRY_LIMIT_REACHED" : error.code,
  };
}

type NotificationDispatch<Job extends EmailDeliveryJob> =
  | {
      transport: TransactionalEmailTransport;
      prepareMessage?: (job: Job) => TransactionalEmailMessage;
      sendJob?: never;
    }
  | {
      sendJob: (job: Job) => Promise<{ providerMessageId: string }>;
      transport?: never;
      prepareMessage?: never;
    };

function isWebsiteNotification(
  job: EmailDeliveryJob,
): job is TransactionalEmailJob {
  return !("channel" in job);
}

export async function processTransactionalEmailQueue<
  Job extends EmailDeliveryJob,
>(
  options: NotificationDispatch<Job> & {
    queue: TransactionalEmailQueue<Job>;
    now?: Date;
    limit?: number;
  },
): Promise<{
  processed: number;
  accepted: number;
  failed: number;
  reconciled: number;
}> {
  const { succeeded, ...result } = await drainPersistentQueue({
    now: options.now,
    limit: options.limit,
    reconcileStale: (now) => options.queue.reconcileStale(now),
    claim: (now) => options.queue.claim(now),
    async handle(job, now) {
      const siteJob = isWebsiteNotification(job) ? job : null;
      if (
        !options.sendJob &&
        !options.prepareMessage &&
        !siteJob?.recipientVerified
      ) {
        await options.queue.complete(job, {
          result: "permanent_failure",
          errorCode: siteJob
            ? "RECIPIENT_NOT_VERIFIED"
            : "INVALID_NOTIFICATION_PAYLOAD",
        });
        return false;
      }
      let outcome: TransactionalEmailAttemptOutcome;
      try {
        let result: { providerMessageId: string };
        if (options.sendJob) {
          result = await options.sendJob(job);
        } else {
          const message = options.prepareMessage
            ? options.prepareMessage(job)
            : siteJob && {
                to: siteJob.recipient,
                ...renderTransactionalEmail(siteJob),
              };
          if (!message)
            throw new Error("Notificação sem configuração de envio.");
          result = await options.transport.send(message, job.id);
        }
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
      return outcome.result === "accepted";
    },
  });
  return { ...result, accepted: succeeded };
}
