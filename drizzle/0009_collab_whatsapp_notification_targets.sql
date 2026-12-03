-- Preserve the original source uniqueness for order emails.
ALTER TABLE public."transactional_email_outbox"
  DROP CONSTRAINT "transactional_email_outbox_order_history_unique";
CREATE UNIQUE INDEX "transactional_email_outbox_order_history_unique"
  ON public."transactional_email_outbox" ("order_status_history_id")
  WHERE "kind" IN (
    'order_awaiting_payment', 'payment_confirmed', 'payment_not_completed',
    'order_preparing', 'order_shipped', 'order_delivered', 'order_cancelled', 'refund_confirmed'
  );

ALTER TYPE public.transactional_email_kind ADD VALUE 'payment_confirmed_whatsapp_1';
ALTER TYPE public.transactional_email_kind ADD VALUE 'payment_confirmed_whatsapp_2';

ALTER TABLE public."transactional_email_outbox"
  ADD CONSTRAINT "transactional_email_outbox_whatsapp_source" CHECK (
    "kind"::text NOT IN ('payment_confirmed_whatsapp_1', 'payment_confirmed_whatsapp_2')
    OR "order_status_history_id" IS NOT NULL
  );
