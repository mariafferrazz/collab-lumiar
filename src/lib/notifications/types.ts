import type {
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

export interface TransactionalEmailJob extends TransactionalEmailTemplateInput {
  id: string;
  recipient: string;
  recipientVerified: boolean;
  attemptNumber: number;
  attemptedAt: Date;
}

export interface TransactionalEmailQueueSummary {
  id: string;
  kind: TransactionalEmailKind;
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
