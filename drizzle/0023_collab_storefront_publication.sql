-- A vitrine mantém seus requisitos editoriais e de mídia. A venda valida
-- preço, variação e embalagem ao consultar o catálogo comercial e reservar.
CREATE OR REPLACE FUNCTION "collab_assert_product_publishable"("target_product_id" uuid)
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "products"
    WHERE "id" = "target_product_id" AND "publication_status" = 'published'
  ) THEN
    IF NOT EXISTS (
      SELECT 1 FROM "product_categories" WHERE "product_id" = "target_product_id"
    ) THEN
      RAISE EXCEPTION USING
        ERRCODE = '23514',
        MESSAGE = 'published product requires at least one category';
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM "product_images"
      WHERE "product_id" = "target_product_id" AND "is_primary" = true
    ) THEN
      RAISE EXCEPTION USING
        ERRCODE = '23514',
        MESSAGE = 'published product requires one primary image';
    END IF;
  END IF;
END;
$$;
--> statement-breakpoint
DROP TRIGGER "products_validate_financial_pricing" ON "products";
DROP TRIGGER "product_variations_validate_financial_pricing" ON "product_variations";
DROP TRIGGER "product_financial_costs_validate_product" ON "product_financial_costs";
DROP TRIGGER "product_pricing_scenarios_validate_product" ON "product_pricing_scenarios";
DROP FUNCTION "collab_validate_product_financial_dependencies"();
DROP FUNCTION "collab_assert_product_financially_publishable"(uuid);
