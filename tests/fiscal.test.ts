import assert from "node:assert/strict";
import test from "node:test";

import {
  validateFiscalDocumentDraftInput,
  validateFiscalSettingsInput,
  validateProductFiscalProfileInput,
} from "@/lib/fiscal/validation";

test("mantém configuração fiscal incompleta sem inventar dados", () => {
  const result = validateFiscalSettingsInput({
    issuerEnvironment: "disabled",
  });
  assert.equal(result.success, true);
  if (!result.success) return;
  assert.equal(result.data.status, "incomplete");
  assert.equal(result.data.cnpj, null);
  assert.equal(result.data.taxRegimeCode, null);
  assert.equal(result.data.defaultOperationNature, null);
});

test("normaliza somente formatos fiscais informados", () => {
  const result = validateFiscalSettingsInput({
    cnpj: "12.345.678/0001-90",
    postalCode: "28680-000",
    stateCode: "rj",
    issuerEnvironment: "homologation",
    requestAccountingValidation: "on",
  });
  assert.equal(result.success, true);
  if (!result.success) return;
  assert.equal(result.data.cnpj, "12345678000190");
  assert.equal(result.data.postalCode, "28680000");
  assert.equal(result.data.stateCode, "RJ");
  assert.equal(result.data.status, "pending_accounting_validation");
});

test("rejeita códigos malformados sem atribuição automática", () => {
  const result = validateProductFiscalProfileInput({
    productId: "00000000-0000-4000-8000-000000000001",
    ncm: "123",
    cest: "não informado",
    defaultCfop: "51",
    commercialUnit: "un idade",
  });
  assert.equal(result.success, false);
  if (result.success) return;
  assert.ok(result.fieldErrors.ncm);
  assert.ok(result.fieldErrors.cest);
  assert.ok(result.fieldErrors.defaultCfop);
  assert.ok(result.fieldErrors.commercialUnit);
});

test("permite perfil fiscal vazio para produto em rascunho", () => {
  const result = validateProductFiscalProfileInput({
    productId: "00000000-0000-4000-8000-000000000001",
  });
  assert.equal(result.success, true);
  if (!result.success) return;
  assert.equal(result.data.ncm, null);
  assert.equal(result.data.status, "incomplete");
});

test("rascunho fiscal exige pedido, tipo e idempotência válidos", () => {
  const invalid = validateFiscalDocumentDraftInput({
    orderId: "externo",
    documentType: "invoice",
    idempotencyKey: "repetir",
  });
  assert.equal(invalid.success, false);

  const valid = validateFiscalDocumentDraftInput({
    orderId: "00000000-0000-4000-8000-000000000001",
    documentType: "nfe",
    idempotencyKey: "00000000-0000-4000-8000-000000000002",
  });
  assert.equal(valid.success, true);
});
