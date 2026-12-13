"use client";

import Image from "next/image";
import Link from "next/link";
import { useState } from "react";

import {
  AdminActionForm,
  AdminCheckboxField,
  AdminFormSection,
  AdminSelectField,
  AdminTextField,
} from "@/components/admin/admin-form";
import type { AdminActionState } from "@/lib/admin/types";
import { formatPriceInput } from "@/lib/admin/validation";

type FormAction = (
  state: AdminActionState,
  formData: FormData,
) => Promise<AdminActionState>;

export type VariationImage = {
  id: string;
  alt: string;
  linked: boolean;
  src: string;
};

type VariationFormProps = {
  action: FormAction;
  productId: string;
  images?: VariationImage[];
  editorialEditable?: boolean;
  referenceCharacteristics?: Record<string, unknown>;
  variationId?: string;
  values?: {
    sku: string;
    color: string | null;
    size: string | null;
    availableQuantity: number;
    specificPriceInCents: number | null;
    isActive: boolean;
    isDefault: boolean;
    characteristics?: Record<string, unknown>;
  };
};

export function VariationForm({
  action,
  productId,
  variationId,
  values: saved,
  images = [],
  editorialEditable = false,
  referenceCharacteristics,
}: VariationFormProps) {
  return (
    <AdminActionForm
      action={action}
      key={`${variationId ?? productId}:${referenceCharacteristics ? "referencia" : "cadastro"}`}
      subject={saved ? `SKU ${saved.sku}` : undefined}
      referenceDraft={!!referenceCharacteristics}
      savedValues={JSON.stringify(saved)}
      submitLabel={variationId ? "Salvar variação" : "Adicionar variação"}
    >
      {(usingReference) => (
        <VariationFields
          productId={productId}
          variationId={variationId}
          images={images}
          editorialEditable={editorialEditable}
          values={
            usingReference && saved
              ? { ...saved, characteristics: referenceCharacteristics }
              : saved
          }
        />
      )}
    </AdminActionForm>
  );
}

function VariationFields({
  productId,
  variationId,
  images = [],
  editorialEditable = false,
  values,
}: Omit<VariationFormProps, "action" | "referenceCharacteristics">) {
  const [available, setAvailable] = useState(values?.isActive ?? true);
  const option =
    values?.characteristics?.Tipo ?? values?.characteristics?.Essência;
  return (
    <>
      <input name="productId" type="hidden" value={productId} />
      {variationId ? (
        <input name="id" type="hidden" value={variationId} />
      ) : null}
      <AdminFormSection title="Dados da variação">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <AdminTextField
            defaultValue={values?.sku}
            label="SKU *"
            maxLength={80}
            name="sku"
            required
          />
          <AdminTextField
            defaultValue={values?.color ?? ""}
            label="Cor"
            maxLength={80}
            name="color"
          />
          <AdminTextField
            defaultValue={values?.size ?? ""}
            label="Tamanho"
            maxLength={80}
            name="size"
          />
          <AdminCheckboxField
            defaultChecked={values?.isActive ?? true}
            onChange={(event) => setAvailable(event.target.checked)}
            label="Disponibilizar esta opção"
            name="isActive"
          />
          <AdminCheckboxField
            defaultChecked={values?.isDefault}
            disabled={!available}
            hint="Ao selecionar uma opção disponível, ela substitui a opção que aparece primeiro."
            label="Exibir esta opção primeiro"
            name="isDefault"
          />
        </div>
      </AdminFormSection>
      {variationId && (
        <fieldset
          className="grid gap-3 rounded-xl border border-border bg-background p-4 sm:grid-cols-2"
          disabled={!editorialEditable}
        >
          <legend className="px-1 text-sm font-bold">Opção na vitrine</legend>
          <AdminSelectField
            defaultValue={
              typeof values?.characteristics?.Tipo === "string"
                ? "Tipo"
                : typeof values?.characteristics?.Essência === "string"
                  ? "Essência"
                  : ""
            }
            label="Tipo de seletor"
            name="optionName"
          >
            <option value="">Usar cor ou tamanho</option>
            <option value="Essência">Essência</option>
            <option value="Tipo">Tipo</option>
          </AdminSelectField>
          <AdminTextField
            defaultValue={typeof option === "string" ? option : ""}
            label="Nome da opção"
            name="optionLabel"
            maxLength={180}
          />
          <AdminTextField
            defaultValue={
              typeof values?.characteristics?.nomeDoBlend === "string"
                ? values.characteristics.nomeDoBlend
                : ""
            }
            label="Nome do blend"
            name="blendName"
            maxLength={180}
          />
          <details className="min-w-0 rounded-lg border border-border p-3 sm:col-span-2">
            <summary className="cursor-pointer text-sm font-bold text-brand">
              Foto da variação ·{" "}
              {images.find(
                (image) => image.id === values?.characteristics?.productImageId,
              )?.alt ?? "Galeria geral"}
            </summary>
            <p className="mt-2 text-xs text-muted">
              A foto da variação também pode ficar na galeria. A galeria define
              quais fotos aparecem ao público após a publicação.
            </p>
            <div className="mt-3 grid max-h-80 gap-2 overflow-y-auto sm:grid-cols-2">
              <label className="flex min-w-0 items-center gap-3 rounded-lg border border-border p-2 text-sm">
                <input
                  defaultChecked={!values?.characteristics?.productImageId}
                  name="productImageId"
                  type="radio"
                  value=""
                />
                Usar galeria geral
              </label>
              {images.map((image) => (
                <label
                  className="flex min-w-0 cursor-pointer items-center gap-3 rounded-lg border border-border p-2 text-sm has-[:checked]:border-brand has-[:checked]:bg-brand/5"
                  key={image.id}
                >
                  <input
                    defaultChecked={
                      values?.characteristics?.productImageId === image.id
                    }
                    name="productImageId"
                    type="radio"
                    value={image.id}
                  />
                  <Image
                    alt=""
                    className="h-12 w-12 shrink-0 rounded object-contain"
                    height={48}
                    src={image.src}
                    unoptimized
                    width={48}
                  />
                  <span className="min-w-0 break-words">
                    {image.alt}
                    {!image.linked && (
                      <small className="block text-muted">Privada</small>
                    )}
                  </span>
                </label>
              ))}
            </div>
          </details>
          {!editorialEditable && (
            <p className="text-sm text-muted sm:col-span-2">
              Para editar estas opções, salve o produto como rascunho.
            </p>
          )}
        </fieldset>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <AdminFormSection title="Estoque">
          {variationId ? (
            <div className="grid gap-2 text-sm">
              <span className="font-bold text-ink">
                Saldo salvo · {values?.availableQuantity ?? 0}
              </span>
              <Link className="text-link" href="/admin/estoque">
                Ajustar no controle de estoque
              </Link>
              <input
                name="availableQuantity"
                type="hidden"
                value={values?.availableQuantity ?? 0}
              />
            </div>
          ) : (
            <AdminTextField
              defaultValue={0}
              label="Estoque inicial *"
              min={0}
              name="availableQuantity"
              required
              type="number"
            />
          )}
        </AdminFormSection>
        <AdminFormSection title="Preço específico">
          <AdminTextField
            defaultValue={formatPriceInput(
              values?.specificPriceInCents ?? null,
            )}
            hint="Em branco, utiliza o preço principal do produto."
            inputMode="decimal"
            label="Preço em reais"
            name="specificPrice"
          />
        </AdminFormSection>
      </div>
    </>
  );
}

export function SimpleProductSkuForm({
  action,
  productId,
  unit,
}: {
  action: FormAction;
  productId: string;
  unit?: { id: string; sku: string };
}) {
  return (
    <AdminActionForm
      action={action}
      subject="SKU do produto"
      key={productId}
      savedValues={JSON.stringify(unit)}
      submitLabel="Salvar SKU"
    >
      <input name="productId" type="hidden" value={productId} />
      <input name="variationId" type="hidden" value={unit?.id ?? ""} />
      <div className="grid gap-4 sm:grid-cols-2">
        <AdminTextField
          defaultValue={unit?.sku}
          label="SKU *"
          maxLength={80}
          name="sku"
          required
        />
        {!unit && (
          <AdminTextField
            defaultValue={0}
            label="Estoque inicial *"
            min={0}
            name="availableQuantity"
            required
            type="number"
          />
        )}
      </div>
    </AdminActionForm>
  );
}

type ShippingValues = {
  itemWeightGrams: number;
  itemHeightCm: number;
  itemWidthCm: number;
  itemLengthCm: number;
  packageWeightGrams: number;
  packageHeightCm: number;
  packageWidthCm: number;
  packageLengthCm: number;
  isFragile: boolean;
  shipsSeparately: boolean;
  unitsPerPackage: number;
};

export function ShippingProfileForm({
  action,
  productId,
  variationId,
  values,
  subject,
}: {
  action: FormAction;
  productId?: string;
  subject?: string;
  variationId?: string;
  values?: ShippingValues | null;
}) {
  const measurementFields = [
    ["itemWeightGrams", "Peso do item (g)", values?.itemWeightGrams],
    ["itemHeightCm", "Altura do item (cm)", values?.itemHeightCm],
    ["itemWidthCm", "Largura do item (cm)", values?.itemWidthCm],
    ["itemLengthCm", "Comprimento do item (cm)", values?.itemLengthCm],
    ["packageWeightGrams", "Peso embalado (g)", values?.packageWeightGrams],
    ["packageHeightCm", "Altura embalada (cm)", values?.packageHeightCm],
    ["packageWidthCm", "Largura embalada (cm)", values?.packageWidthCm],
    ["packageLengthCm", "Comprimento embalado (cm)", values?.packageLengthCm],
  ] as const;

  return (
    <AdminActionForm
      action={action}
      subject={subject}
      submitLabel="Salvar logística"
      key={variationId ?? productId}
      savedValues={JSON.stringify(values)}
    >
      <input name="productId" type="hidden" value={productId ?? ""} />
      <input name="variationId" type="hidden" value={variationId ?? ""} />
      {[
        { title: "Medidas da peça", fields: measurementFields.slice(0, 4) },
        { title: "Medidas da embalagem", fields: measurementFields.slice(4) },
      ].map(({ title, fields }) => (
        <AdminFormSection key={title} title={title}>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {fields.map(([name, label, value]) => (
              <AdminTextField
                defaultValue={value ?? ""}
                inputMode="decimal"
                key={name}
                label={`${label} *`}
                name={name}
                required
              />
            ))}
          </div>
        </AdminFormSection>
      ))}
      <AdminFormSection title="Regras da embalagem">
        <AdminTextField
          defaultValue={values?.unitsPerPackage ?? 1}
          label="Unidades por embalagem *"
          min={1}
          name="unitsPerPackage"
          required
          type="number"
        />
        <div className="grid gap-3 sm:grid-cols-2">
          <AdminCheckboxField
            defaultChecked={values?.isFragile}
            label="Produto frágil"
            name="isFragile"
          />
          <AdminCheckboxField
            defaultChecked={values?.shipsSeparately}
            hint="Exige uma unidade por embalagem."
            label="Enviar separadamente"
            name="shipsSeparately"
          />
        </div>
      </AdminFormSection>
    </AdminActionForm>
  );
}

export function StockAdjustmentForm({
  action,
  variationId,
  quantity,
  updatedAt,
}: {
  action: FormAction;
  variationId: string;
  quantity: number;
  updatedAt: Date;
}) {
  return (
    <AdminActionForm
      action={action}
      className="flex min-w-[15rem] flex-wrap items-end gap-2"
      submitLabel="Atualizar"
      key={variationId}
      savedValues={updatedAt.toISOString()}
    >
      <input name="variationId" type="hidden" value={variationId} />
      <input name="expectedAvailableQuantity" type="hidden" value={quantity} />
      <input
        name="expectedUpdatedAt"
        type="hidden"
        value={updatedAt.toISOString()}
      />
      <AdminTextField
        defaultValue={quantity}
        label="Quantidade"
        min={0}
        name="availableQuantity"
        required
        type="number"
      />
    </AdminActionForm>
  );
}
