ALTER TABLE "product_pricing_scenarios"
  DROP CONSTRAINT "product_pricing_scenarios_validation_complete",
  ADD CONSTRAINT "product_pricing_scenarios_validation_complete" CHECK (
    "status" <> 'validated' OR (
      "calculation_residual_in_cents" IS NOT NULL AND "final_merchandise_price_in_cents" IS NOT NULL
      AND "validated_by_user_id" IS NOT NULL AND "validated_at" IS NOT NULL
      AND ("calculation_version" IN ('collab-pricing-v2', 'collab-pricing-v3') OR (
        "payment_fee_rule_id" IS NOT NULL AND "tax_rule_id" IS NOT NULL
        AND "expected_payment_fee_in_cents" IS NOT NULL AND "expected_tax_in_cents" IS NOT NULL
      ))
    )
  );

CREATE OR REPLACE FUNCTION "collab_validate_pricing_scenario"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  cost_row "product_financial_costs"%ROWTYPE;
  payment_row "financial_charge_rules"%ROWTYPE;
  tax_row "financial_charge_rules"%ROWTYPE;
  policy_row "financial_pricing_policies"%ROWTYPE;
BEGIN
  IF NEW."status" <> 'validated' THEN
    RETURN NEW;
  END IF;

  SELECT * INTO cost_row FROM "product_financial_costs" WHERE "id" = NEW."cost_id";
  SELECT * INTO policy_row FROM "financial_pricing_policies" WHERE "id" = cost_row."policy_id";
  IF NEW."calculation_version" IN ('collab-pricing-v2', 'collab-pricing-v3') THEN
    IF policy_row."status" IS DISTINCT FROM 'approved'
      OR policy_row."effective_from" > now()
      OR (policy_row."effective_until" IS NOT NULL AND policy_row."effective_until" <= now())
      OR NEW."final_merchandise_price_in_cents" IS DISTINCT FROM (
        CASE WHEN NEW."calculation_version" = 'collab-pricing-v3'
          THEN (cost_row."artist_cost_in_cents"::bigint * 160 + 50) / 100
          ELSE cost_row."commercial_base_in_cents"
        END
      )
      OR NEW."calculation_residual_in_cents" IS DISTINCT FROM 0 THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'invalid fixed-margin pricing';
    END IF;
    RETURN NEW;
  END IF;

  SELECT * INTO payment_row FROM "financial_charge_rules" WHERE "id" = NEW."payment_fee_rule_id";
  SELECT * INTO tax_row FROM "financial_charge_rules" WHERE "id" = NEW."tax_rule_id";

  IF policy_row."status" <> 'approved'
    OR policy_row."effective_from" > now()
    OR (policy_row."effective_until" IS NOT NULL AND policy_row."effective_until" <= now())
    OR payment_row."status" <> 'approved' OR payment_row."kind" <> 'payment_fee'
    OR tax_row."status" <> 'approved' OR tax_row."kind" <> 'tax'
    OR payment_row."payment_method" IS DISTINCT FROM NEW."payment_method"
    OR payment_row."effective_from" > now()
    OR (payment_row."effective_until" IS NOT NULL AND payment_row."effective_until" <= now())
    OR tax_row."effective_from" > now()
    OR (tax_row."effective_until" IS NOT NULL AND tax_row."effective_until" <= now())
    OR payment_row."application_scope" <> 'per_item'
    OR tax_row."application_scope" <> 'per_item' THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'validated pricing requires approved per-item policy and rules';
  END IF;

  IF NEW."final_merchandise_price_in_cents" < cost_row."commercial_base_in_cents"
    OR NEW."final_merchandise_price_in_cents" <>
      cost_row."commercial_base_in_cents"
      + NEW."expected_payment_fee_in_cents"
      + NEW."expected_tax_in_cents"
      + NEW."calculation_residual_in_cents" THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'validated pricing totals do not reconcile';
  END IF;
  RETURN NEW;
END;
$$;

ALTER TABLE "financial_order_snapshots"
  DROP CONSTRAINT "financial_order_snapshots_net_margin",
  ADD CONSTRAINT "financial_order_snapshots_net_margin" CHECK (
    coalesce("provider_withholding_in_cents", 0) >= 0
    AND coalesce("operating_expense_in_cents", 0) >= 0
    AND ("calculation_version" <> 'collab-pricing-v3' OR (
      "artist_cost_in_cents" = round("merchandise_amount_in_cents"::numeric * 0.60)
      AND "commercial_addition_in_cents" = "merchandise_amount_in_cents" - "artist_cost_in_cents"
      AND "owner_share_in_cents" = "commercial_addition_in_cents" / 2
      AND "organizer_share_in_cents" = "commercial_addition_in_cents" / 2
    ))
    AND ("calculation_version" NOT IN ('collab-pricing-v2', 'collab-pricing-v3') OR "reconciliation_status" <> 'reconciled' OR (
      "actual_payment_fee_in_cents" IS NOT NULL AND "actual_tax_in_cents" IS NOT NULL
      AND "provider_withholding_in_cents" IS NOT NULL AND "operating_expense_in_cents" IS NOT NULL
      AND "settled_margin_in_cents" IS NOT NULL AND "settled_margin_in_cents" >= 0
      AND "settled_margin_in_cents" = "commercial_addition_in_cents"
        - "actual_payment_fee_in_cents" - "actual_tax_in_cents" - "operating_expense_in_cents"
      AND "actual_tax_in_cents" >= "provider_withholding_in_cents"
      AND "net_received_in_cents" IS NOT NULL
      AND "net_received_in_cents" = "transaction_amount_in_cents"
        - "actual_payment_fee_in_cents" - "provider_withholding_in_cents"
      AND "refunded_amount_in_cents" = 0 AND NOT "provider_charges_need_review"
    ))
  );
