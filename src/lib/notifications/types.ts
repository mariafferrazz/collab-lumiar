import type {
  TikTokNotificationKind,
  TransactionalEmailAttemptResult,
  TransactionalEmailKind,
  TransactionalEmailStatus,
} from "@/db/schema/enums";

export interface TransactionalEmailItem {
  name: string;
  quantity: number;
}

export interface TransactionalEmailTemplateInput {
  kind: TransactionalEmailKind;
  customerName: string;
  orderId: string;
  orderUrl: string;
  items: TransactionalEmailItem[];
  totalAmountInCents: number | null;
  shippingCity: string;
  shippingStateCode: string;
  paymentOutcome?: "rejected" | "cancelled";
}

export interface TransactionalEmailContent {
  subject: string;
  html: string;
  text: string;
}

export interface TransactionalEmailMessage extends TransactionalEmailContent {
  to: string | string[];
  replyTo?: string;
}

export interface NotificationAttempt {
  id: string;
  attemptNumber: number;
  attemptedAt: Date;
}

export interface TransactionalEmailJob
  extends TransactionalEmailTemplateInput,
    NotificationAttempt {
  recipient: string;
  recipientVerified: boolean;
}

export interface TikTokNotificationJob extends NotificationAttempt {
  channel: "tiktok_shop";
  kind: TikTokNotificationKind;
  orderId: string | null;
  externalOrderId: string | null;
  externalShopId: string | null;
  environment: string;
  reference: string | null;
  reason: string | null;
  deadlineAt: Date | null;
}

export type EmailDeliveryJob = TransactionalEmailJob | TikTokNotificationJob;

export interface TransactionalEmailQueueSummary {
  id: string;
  kind: TransactionalEmailKind | TikTokNotificationKind;
  status: TransactionalEmailStatus;
  attemptsCount: number;
  lastErrorCode: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface TransactionalEmailAttemptOutcome {
  result: TransactionalEmailAttemptResult;
  providerMessageId?: string;
  errorCode?: string;
  nextAttemptAt?: Date;
}
