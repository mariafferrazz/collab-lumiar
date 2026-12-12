"use client";

import {
  AdminActionForm,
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
            hint="Se ficar vazio, será derivado do nome."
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

      <ProductAttributes values={values?.characteristics ?? {}} />

      <AdminFormSection title="Autoria e categorias">
        <AdminSelectField
          defaultValue={values?.artistId ?? ""}
          label="Artista responsável *"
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
        <p className="rounded-xl border border-brand/20 bg-brand/5 p-4 text-xs leading-5 text-muted">
          O custo pode ser registrado agora. A escolha de taxas, tributos,
          modalidade e validação final ocorre nos detalhes do produto.
        </p>
      </AdminFormSection>

      <p className="rounded-xl border border-brand/20 bg-brand/5 p-4 text-sm leading-6 text-muted">
        O formulário salva em rascunho. Revise a apresentação na prévia privada
        e use Publicar nos detalhes do produto.
      </p>
    </>
  );
}
