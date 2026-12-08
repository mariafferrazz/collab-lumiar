import "server-only";

import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";

import { artists } from "@/db/schema/artists";
import {
  productFinancialCosts as costs,
  financialPricingPolicies as policies,
} from "@/db/schema/financial";
import {
  mediaAssets,
  mediaVariants,
  productImages,
  productMediaLinks,
} from "@/db/schema/media";
import {
  salesChannelConnections as connections,
  salesChannelProducts as products,
  salesChannelSkus as skus,
} from "@/db/schema/sales-channels";
import {
  tiktokShopListingDrafts as drafts,
  type TikTokListingSettings,
} from "@/db/schema/tiktok-shop-catalog";
import { getProductDetail } from "@/lib/admin/catalog-repository";
import { calculateCollabMerchandisePrice } from "@/lib/financial/calculation";
import type { database } from "@/lib/server/database";
import {
  type CatalogVariant,
  type ListingSource,
  TikTokCatalogError,
} from "./catalog-model";

type Database = typeof database;
type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
type Listing = {
  id: string;
  externalReference?: string;
  skus: { variationId: string; externalSkuId: string }[];
};
const CLEAR_SUBMISSION = {
  submissionKey: null,
  submissionPhase: null,
  submissionStartedAt: null,
  submittedProductId: null,
};
const stillPreparing = (date: Date | null) =>
  Boolean(date && Date.now() - date.getTime() < 15 * 60_000);

export function createTikTokCatalogStore(db: Database, connectionId: string) {
  const draftScope = (productId: string) =>
    and(eq(drafts.connectionId, connectionId), eq(drafts.productId, productId));
  const productScope = (productId: string) =>
    and(
      eq(products.connectionId, connectionId),
      eq(products.productId, productId),
    );
  const submissionScope = (productId: string, key: string) =>
    and(draftScope(productId), eq(drafts.submissionKey, key));

  async function activeTransaction<Value>(
    run: (tx: Transaction) => Promise<Value>,
  ) {
    return db.transaction(async (tx) => {
      const [connection] = await tx
        .select({ status: connections.status })
        .from(connections)
        .where(
          and(
            eq(connections.id, connectionId),
            eq(connections.channelCode, "tiktok_shop"),
          ),
        )
        .for("update");
      if (connection?.status !== "active")
        throw new TikTokCatalogError(
          "A conexão TikTok Shop precisa estar ativa.",
        );
      return run(tx);
    });
  }

  return {
    async source(productId: string) {
      const detail = await getProductDetail(db, productId);
      if (!detail)
        throw new TikTokCatalogError("Produto do catálogo não encontrado.");
      const variants = detail.variations.filter(({ isActive }) => isActive);
      const [financial, photos, [artist]] = await Promise.all([
        db
          .select({
            productId: costs.productId,
            variationId: costs.variationId,
            basePriceInCents: costs.artistCostInCents,
            approved: sql<boolean>`${policies.status} = 'approved'
              AND ${policies.effectiveFrom} <= now()
              AND (${policies.effectiveUntil} IS NULL OR ${policies.effectiveUntil} > now())`,
          })
          .from(costs)
          .innerJoin(policies, eq(costs.policyId, policies.id))
          .where(
            or(
              eq(costs.productId, productId),
              variants.length
                ? inArray(
                    costs.variationId,
                    variants.map(({ id }) => id),
                  )
                : undefined,
            ),
          ),
        db
          .select({
            assetId: mediaAssets.id,
            altText: productImages.altText,
            width: mediaVariants.width,
            height: mediaVariants.height,
            sha256: mediaVariants.sha256,
          })
          .from(productImages)
          .innerJoin(
            productMediaLinks,
            eq(productImages.id, productMediaLinks.productImageId),
          )
          .innerJoin(
            mediaAssets,
            eq(productMediaLinks.mediaAssetId, mediaAssets.id),
          )
          .innerJoin(
            mediaVariants,
            eq(mediaVariants.mediaAssetId, mediaAssets.id),
          )
          .where(
            and(
              eq(productImages.productId, productId),
              eq(mediaAssets.productId, productId),
              eq(mediaAssets.status, "ready"),
              eq(mediaVariants.kind, "large"),
            ),
          )
          .orderBy(
            desc(productImages.isPrimary),
            asc(productImages.displayOrder),
          )
          .limit(9),
        db
          .select({ active: artists.isActive })
          .from(artists)
          .where(eq(artists.id, detail.product.artistId)),
      ]);
      const productCost = financial.find((row) => row.productId === productId);
      const variations: CatalogVariant[] = variants.map((row) => {
        const profile =
          detail.variationShippingProfiles.find(
            (item) => item.variationId === row.id,
          ) ?? detail.shippingProfile;
        const cost =
          financial.find((item) => item.variationId === row.id) ?? productCost;
        return {
          id: row.id,
          sku: row.sku,
          color: row.color,
          size: row.size,
          sitePriceInCents:
            row.specificPriceInCents ?? detail.product.priceInCents,
          financialPriceInCents: cost?.approved
            ? calculateCollabMerchandisePrice(cost.basePriceInCents)
            : null,
          parcel: profile
            ? {
                weight: profile.packageWeightGrams,
                height: profile.packageHeightCm,
                width: profile.packageWidthCm,
                length: profile.packageLengthCm,
                units: profile.unitsPerPackage,
              }
            : null,
        };
      });
      const source: ListingSource = {
        productId,
        title: detail.product.name,
        artist: detail.product.artistName,
        description: detail.product.description,
        photos,
        variations,
      };
      return {
        source,
        available:
          Boolean(artist?.active) &&
          detail.product.publicationStatus !== "archived",
      };
    },

    async state(productId: string) {
      const [[draft], [link], mappedSkus] = await Promise.all([
        db.select().from(drafts).where(draftScope(productId)),
        db.select().from(products).where(productScope(productId)),
        db
          .select({
            variationId: skus.variationId,
            externalSkuId: skus.externalSkuId,
          })
          .from(skus)
          .where(
            and(
              eq(skus.connectionId, connectionId),
              eq(skus.productId, productId),
            ),
          ),
      ]);
      return { draft, link, mappedSkus };
    },

    async save(
      productId: string,
      categoryId: string,
      settings: TikTokListingSettings,
      revision: number,
    ) {
      await activeTransaction(async (tx) => {
        const [draft] = await tx
          .select()
          .from(drafts)
          .where(draftScope(productId))
          .for("update");
        if ((draft?.revision ?? 0) !== revision) {
          throw new TikTokCatalogError(
            "O rascunho mudou. Reabra a página antes de salvar.",
          );
        }
        if (
          draft?.submissionPhase === "submitted" ||
          stillPreparing(draft?.submissionStartedAt ?? null)
        ) {
          throw new TikTokCatalogError(
            "Resolva o envio em andamento antes de editar este rascunho.",
          );
        }
        await tx
          .insert(drafts)
          .values({
            connectionId,
            productId,
            externalCategoryId: categoryId,
            settings,
          })
          .onConflictDoUpdate({
            target: [drafts.connectionId, drafts.productId],
            set: {
              ...CLEAR_SUBMISSION,
              externalCategoryId: categoryId,
              settings,
              revision: sql`${drafts.revision} + 1`,
              updatedAt: sql`now()`,
            },
          });
      });
    },

    async claim(productId: string, revision: number) {
      return activeTransaction(async (tx) => {
        const [draft] = await tx
          .select()
          .from(drafts)
          .where(draftScope(productId))
          .for("update");
        const [link] = await tx
          .select({ id: products.externalProductId })
          .from(products)
          .where(productScope(productId));
        if (
          link ||
          !draft ||
          draft.revision !== revision ||
          draft.submissionPhase === "submitted" ||
          stillPreparing(draft.submissionStartedAt)
        ) {
          throw new TikTokCatalogError(
            "O rascunho foi alterado, está em envio ou já tem anúncio vinculado.",
          );
        }
        const key = randomUUID();
        await tx
          .update(drafts)
          .set({
            submissionKey: key,
            submissionPhase: "preparing",
            submissionStartedAt: sql`clock_timestamp()`,
          })
          .where(draftScope(productId));
        return key;
      });
    },

    async markSubmitted(productId: string, key: string) {
      await activeTransaction(async (tx) => {
        const [updated] = await tx
          .update(drafts)
          .set({
            submissionPhase: "submitted",
            submissionStartedAt: sql`clock_timestamp()`,
          })
          .where(
            and(
              submissionScope(productId, key),
              eq(drafts.submissionPhase, "preparing"),
            ),
          )
          .returning({ productId: drafts.productId });
        if (!updated)
          throw new TikTokCatalogError(
            "A preparação expirou. Reabra a prévia.",
          );
      });
    },

    async releasePreparation(productId: string, key: string) {
      await db
        .update(drafts)
        .set(CLEAR_SUBMISSION)
        .where(
          and(
            submissionScope(productId, key),
            eq(drafts.submissionPhase, "preparing"),
          ),
        );
    },

    async releaseRejectedSubmission(productId: string, key: string) {
      await db
        .update(drafts)
        .set(CLEAR_SUBMISSION)
        .where(
          and(
            submissionScope(productId, key),
            eq(drafts.submissionPhase, "submitted"),
            isNull(drafts.submittedProductId),
          ),
        );
    },

    async recordReceipt(
      productId: string,
      key: string,
      externalProductId: string,
    ) {
      await db
        .update(drafts)
        .set({ submittedProductId: externalProductId })
        .where(
          and(
            submissionScope(productId, key),
            eq(drafts.submissionPhase, "submitted"),
          ),
        );
    },

    async link(productId: string, listing: Listing) {
      try {
        await activeTransaction(async (tx) => {
          const [draft] = await tx
            .select()
            .from(drafts)
            .where(draftScope(productId))
            .for("update");
          if (
            draft?.submissionPhase === "preparing" &&
            stillPreparing(draft.submissionStartedAt)
          ) {
            throw new TikTokCatalogError(
              "A preparação do novo anúncio ainda está em andamento.",
            );
          }
          if (
            draft?.submissionPhase === "submitted" &&
            (draft.submittedProductId
              ? draft.submittedProductId !== listing.id
              : listing.externalReference !== productId)
          ) {
            throw new TikTokCatalogError(
              "Confirme no Seller Center o anúncio gerado por este envio antes de vincular.",
            );
          }
          await tx
            .insert(products)
            .values({ connectionId, productId, externalProductId: listing.id })
            .onConflictDoNothing({
              target: [products.connectionId, products.productId],
            });
          const [link] = await tx
            .select()
            .from(products)
            .where(productScope(productId));
          if (link?.externalProductId !== listing.id)
            throw new TikTokCatalogError(
              "O produto já tem outro anúncio vinculado.",
            );
          for (const sku of listing.skus) {
            await tx
              .insert(skus)
              .values({ connectionId, productId, ...sku })
              .onConflictDoNothing({
                target: [skus.connectionId, skus.variationId],
              });
          }
          const mapped = await tx
            .select()
            .from(skus)
            .where(
              and(
                eq(skus.connectionId, connectionId),
                eq(skus.productId, productId),
              ),
            );
          if (
            mapped.length !== listing.skus.length ||
            listing.skus.some(
              (sku) =>
                !mapped.some(
                  (row) =>
                    row.variationId === sku.variationId &&
                    row.externalSkuId === sku.externalSkuId,
                ),
            )
          ) {
            throw new TikTokCatalogError(
              "Já existe um vínculo diferente para os SKUs desse produto.",
            );
          }
          if (draft?.submissionPhase)
            await tx
              .update(drafts)
              .set(CLEAR_SUBMISSION)
              .where(draftScope(productId));
        });
      } catch (error) {
        const cause =
          error instanceof Error && error.cause ? error.cause : error;
        if (
          cause &&
          typeof cause === "object" &&
          "code" in cause &&
          cause.code === "23505"
        ) {
          throw new TikTokCatalogError(
            "Este anúncio ou SKU já está vinculado a outro produto.",
          );
        }
        throw error;
      }
    },
  };
}
