"use client";

import { useState } from "react";
import {
  AdminActionForm,
  AdminCheckboxField,
  AdminFormSection,
  AdminSelectField,
  AdminTextareaField,
  AdminTextField,
} from "@/components/admin/admin-form";
import { ProductAttributes } from "@/components/admin/product-attributes";
import type { AdminActionState } from "@/lib/admin/types";
import { formatPriceInput } from "@/lib/admin/validation";

type FormAction = (
  state: AdminActionState,
  formData: FormData,
) => Promise<AdminActionState>;

type ProductFormProps = {
  action: FormAction;
  artists: { id: string; name: string; isActive: boolean }[];
  categories: { id: string; name: string }[];
  policies?: { id: string; code: string; version: number }[];
  reference?: {
    name: string;
    description: string | null;
    material: string | null;
    productionTechnique: string | null;
    characteristics: Record<string, unknown>;
  };
  values?: {
    id?: string;
    name?: string;
    slug?: string;
    description?: string | null;
    artistId?: string;
    categoryIds?: string[];
    material?: string | null;
    productionTechnique?: string | null;
    characteristics?: Record<string, unknown>;
    priceInCents?: number;
    publicationStatus?: "draft" | "published" | "archived";
    artistCostInCents?: number;
    policyId?: string;
    simpleProduct?: boolean;
    optionsSnapshot?: string;
    variantCount?: number;
    simpleSku?: string;
  };
};

export function ProductForm({
  action,
  artists,
  categories,
  policies = [],
  reference,
  values: saved,
}: ProductFormProps) {
  return (
    <AdminActionForm
      action={action}
      key={`${saved?.id ?? "novo"}:${reference ? "referencia" : "cadastro"}`}
      subject={saved?.name ?? "Novo produto"}
      referenceDraft={!!reference}
      savedValues={JSON.stringify(saved)}
      submitLabel={saved?.id ? "Salvar rascunho" : "Criar rascunho"}
    >
      {(usingReference) => (
        <ProductFields
          artists={artists}
          categories={categories}
          policies={policies}
          values={usingReference ? { ...saved, ...reference } : saved}
        />
      )}
    </AdminActionForm>
  );
}

function ProductFields({
  artists,
  categories,
  policies = [],
  values,
}: Omit<ProductFormProps, "action" | "reference">) {
  const selectedCategories = new Set(values?.categoryIds ?? []);
  const [simple, setSimple] = useState(values?.simpleProduct ?? false);
  const changingMode = simple !== (values?.simpleProduct ?? false);
  return (
    <>
      {values?.id ? <input name="id" type="hidden" value={values.id} /> : null}
      <input
        name="publicationStatus"
        type="hidden"
        value={values?.publicationStatus === "archived" ? "archived" : "draft"}
      />
      <AdminFormSection title="Dados básicos">
        <div className="grid gap-5 sm:grid-cols-2">
          <AdminTextField
            defaultValue={values?.name}
            label="Nome do produto *"
            maxLength={180}
            name="name"
            required
          />
          <AdminTextField
            defaultValue={values?.slug}
            hint="Deixe em branco para gerar pelo nome."
            label="Slug"
            maxLength={200}
            name="slug"
          />
        </div>
        <AdminTextareaField
          defaultValue={values?.description}
          label="Descrição"
          name="description"
          rows={10}
        />
      </AdminFormSection>

      <AdminFormSection title="Tipo de produto">
        <label className="flex items-center gap-3 text-sm font-bold text-ink">
          <input
            checked={simple}
            className="size-4 accent-brand"
            name="simpleProduct"
            onChange={(event) => setSimple(event.target.checked)}
            type="checkbox"
          />
          Este produto não possui variações
        </label>
        {simple && (
          <p className="text-sm text-muted">
            Gerencie SKU, estoque, imagens, preço e logística nos detalhes do
            produto.
          </p>
        )}
        <input
          name="optionsSnapshot"
          type="hidden"
          value={values?.optionsSnapshot ?? "[]"}
        />
        {changingMode && !!values?.variantCount && (
          <div className="rounded-xl border border-warning/30 bg-warning/8 p-4">
            <AdminCheckboxField
              label="Confirmo a alteração do tipo de produto"
              hint={
                simple
                  ? values.simpleSku
                    ? "SKU em uso no modo simples: " +
                      values.simpleSku +
                      ". As demais opções ficarão ocultas, com seus saldos e vínculos preservados."
                    : "As opções cadastradas ficarão ocultas. Configure o SKU do produto quando quiser habilitar a venda."
                  : "As opções que estavam disponíveis voltam para a vitrine quando o produto for publicado. Os SKUs, imagens e saldos são preservados."
              }
              name="confirmProductMode"
            />
          </div>
        )}
      </AdminFormSection>

      <ProductAttributes values={values?.characteristics ?? {}} />

      <AdminFormSection title="Autoria e categorias">
        <AdminSelectField
          defaultValue={values?.artistId ?? ""}
          label="Artista *"
          name="artistId"
          required
        >
          <option disabled value="">
            Selecione um artista
          </option>
          {artists.map((artist) => (
            <option key={artist.id} value={artist.id}>
              {artist.name}
              {artist.isActive ? "" : " — inativo"}
            </option>
          ))}
        </AdminSelectField>
        <fieldset>
          <legend className="text-sm font-bold text-ink">Categorias</legend>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {categories.map((category) => (
              <label
                className="flex items-center gap-3 rounded-xl border border-border bg-background p-3 text-sm"
                key={category.id}
              >
                <input
                  className="size-4 accent-brand"
                  defaultChecked={selectedCategories.has(category.id)}
                  name="categoryIds"
                  type="checkbox"
                  value={category.id}
                />
                {category.name}
              </label>
            ))}
          </div>
        </fieldset>
      </AdminFormSection>

      <AdminFormSection title="Produção">
        <div className="grid gap-5 sm:grid-cols-2">
          <AdminTextField
            defaultValue={values?.material ?? ""}
            label="Material"
            name="material"
          />
          <AdminTextField
            defaultValue={values?.productionTechnique ?? ""}
            label="Técnica de produção"
            name="productionTechnique"
          />
        </div>
      </AdminFormSection>

      <AdminFormSection
        title="Financeiro"
        description="A precificação validada usa acréscimo de 60% sobre a base. A parcela do artista corresponde a 60% do preço final."
      >
        <AdminTextField
          defaultValue={formatPriceInput(values?.priceInCents || null)}
          hint="Opcional para a vitrine. A venda exige uma precificação validada."
          inputMode="decimal"
          label="Preço provisório em reais"
          name="price"
        />
        <div className="grid gap-5 sm:grid-cols-2">
          <AdminTextField
            defaultValue={formatPriceInput(values?.artistCostInCents ?? null)}
            hint="Pode ficar vazio enquanto a negociação estiver pendente."
            inputMode="decimal"
            label="Custo acordado com o artista (R$)"
            name="artistCost"
          />
          <AdminSelectField
            defaultValue={values?.policyId ?? ""}
            label="Política comercial aprovada"
            name="financialPolicyId"
          >
            <option value="">Pendente</option>
            {policies.map((policy) => (
              <option key={policy.id} value={policy.id}>
                {policy.code} · v{policy.version}
              </option>
            ))}
          </AdminSelectField>
        </div>
        <p className="text-xs leading-5 text-muted">
          Configure taxas, tributos e modalidade em Financeiro, nos detalhes do
          produto.
        </p>
      </AdminFormSection>

      {values?.publicationStatus !== "archived" &&
        (values?.publicationStatus === "published" ? (
          <p className="rounded-xl border border-warning/25 bg-warning/8 px-4 py-3 text-sm text-ink">
            Salvar retira o produto da vitrine e o move para rascunho. Revise a
            prévia antes de publicar novamente.
          </p>
        ) : (
          <p className="text-sm text-muted">
            Salve como rascunho e revise a prévia antes de publicar.
          </p>
        ))}
    </>
  );
}
