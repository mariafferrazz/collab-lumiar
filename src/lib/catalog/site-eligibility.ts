import { sql } from "drizzle-orm";

import { artists } from "@/db/schema/artists";
import { products } from "@/db/schema/catalog";
import { CURRENT_PRICING_VERSION } from "@/lib/financial/calculation";

export const validatedPublicPrice = sql<number | null>`(
  select pricing."final_merchandise_price_in_cents"
  from "product_financial_costs" costs
  inner join "product_pricing_scenarios" pricing
    on pricing."cost_id" = costs."id"
  where costs."product_id" = "products"."id"
    and pricing."status" = 'validated'
    and pricing."is_default" = true
    and pricing."calculation_version" = ${CURRENT_PRICING_VERSION}
    and pricing."final_merchandise_price_in_cents" > 0
    and pricing."final_merchandise_price_in_cents" = "products"."price_in_cents"
  limit 1
)`;

export const validatedVariationPrice = sql<number | null>`(
  select pricing."final_merchandise_price_in_cents"
  from "product_financial_costs" costs
  inner join "product_pricing_scenarios" pricing
    on pricing."cost_id" = costs."id"
  where costs."variation_id" = "product_variations"."id"
    and pricing."status" = 'validated'
    and pricing."is_default" = true
    and pricing."calculation_version" = ${CURRENT_PRICING_VERSION}
    and pricing."final_merchandise_price_in_cents" > 0
    and pricing."final_merchandise_price_in_cents"
      = "product_variations"."specific_price_in_cents"
  limit 1
)`;

export const hasCurrentVariationPrice = sql<boolean>`(
  ${validatedVariationPrice} is not null
  or (
    "product_variations"."specific_price_in_cents" is null
    and not exists (
      select 1 from "product_financial_costs"
      where "variation_id" = "product_variations"."id"
    )
  )
)`;

export const storefrontVisibleProduct = sql<boolean>`(
  ${products.publicationStatus} = 'published'
  and ${artists.isActive}
  and ${products.publishedAt} is not null
  and exists (
    select 1 from "product_categories"
    where "product_categories"."product_id" = ${products.id}
  )
  and exists (
    select 1 from "product_images"
    where "product_images"."product_id" = ${products.id}
      and "product_images"."is_primary"
  )
)`;

export const pricedPublishedProduct = sql<boolean>`(
  ${storefrontVisibleProduct}
  and ${validatedPublicPrice} is not null
  and exists (
    select 1 from "product_variations" default_variation
    where default_variation."product_id" = ${products.id}
      and default_variation."is_active"
      and default_variation."is_default"
  )
)`;

export const siteVariationHasShippingProfile = sql<boolean>`exists (
  select 1 from "shipping_profiles" profile
  where profile."variation_id" = "product_variations"."id"
     or profile."product_id" = "product_variations"."product_id"
)`;

export const siteVariationIsCommercial = sql<boolean>`(
  "product_variations"."is_active"
  and ${hasCurrentVariationPrice}
  and ${siteVariationHasShippingProfile}
)`;

export const siteProductIsCommercial = sql<boolean>`(
  ${pricedPublishedProduct}
  and exists (
    select 1 from "product_variations"
    where "product_variations"."product_id" = ${products.id}
      and ${siteVariationIsCommercial}
  )
)`;
