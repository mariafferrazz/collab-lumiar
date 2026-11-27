import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { NextRequest } from "next/server";

import {
  AUTH_ROLES,
  hasAdminRole,
  hasCustomerAccountRole,
} from "@/lib/auth/permissions";
import {
  isDeliveryAddressComplete,
  isUuid,
  validateCustomerAddressInput,
  validateCustomerProfileInput,
} from "@/lib/customer-account/validation";
import { proxy } from "@/proxy";

const validAddress = {
  label: "  Casa   da serra ",
  recipientName: " Maria   da Serra ",
  postalCode: "28616-000",
  street: " Rua   Principal ",
  number: "10",
  complement: "  Fundos ",
  neighborhood: "Centro",
  city: "Lumiar",
  stateCode: "rj",
  isDefault: "on",
};

test("normaliza endereço brasileiro e prepara dados confiáveis de entrega", () => {
  const result = validateCustomerAddressInput(validAddress);
  assert.equal(result.success, true);
  if (!result.success) return;

  assert.deepEqual(result.data, {
    label: "Casa da serra",
    recipientName: "Maria da Serra",
    postalCode: "28616000",
    street: "Rua Principal",
    number: "10",
    complement: "Fundos",
    neighborhood: "Centro",
    city: "Lumiar",
    stateCode: "RJ",
    isDefault: true,
  });
  assert.equal(isDeliveryAddressComplete(result.data), true);
});

test("rejeita CEP, UF e campos obrigatórios malformados", () => {
  const result = validateCustomerAddressInput({
    ...validAddress,
    postalCode: "123",
    stateCode: "XX",
    street: "",
  });
  assert.equal(result.success, false);
  if (result.success) return;

  assert.deepEqual(Object.keys(result.fieldErrors).sort(), [
    "postalCode",
    "stateCode",
    "street",
  ]);
  assert.doesNotMatch(JSON.stringify(result), /password|token|secret/iu);
});

test("perfil aceita somente o nome e nunca promove papel", () => {
  const untrusted = {
    name: "  Cliente   Teste ",
    role: "ADMIN",
    id: "forjado",
  };
  const result = validateCustomerProfileInput(untrusted);

  assert.deepEqual(result, {
    success: true,
    data: { name: "Cliente Teste" },
  });
  assert.equal("role" in (result.success ? result.data : {}), false);
  assert.equal("id" in (result.success ? result.data : {}), false);
});

test("CUSTOMER e ADMIN acessam a própria conta sem elevar permissões", () => {
  assert.equal(hasCustomerAccountRole(AUTH_ROLES.customer), true);
  assert.equal(hasCustomerAccountRole(AUTH_ROLES.admin), true);
  assert.equal(hasCustomerAccountRole(undefined), false);
  assert.equal(hasCustomerAccountRole("OWNER"), false);
  assert.equal(hasAdminRole(AUTH_ROLES.customer), false);
});

test("visitante sem sessão é direcionado ao login da área solicitada", () => {
  const response = proxy(
    new NextRequest("https://collab.example/minha-conta/pedidos"),
  );

  assert.equal(response.status, 307);
  assert.equal(
    response.headers.get("location"),
    "https://collab.example/entrar?next=%2Fminha-conta%2Fpedidos",
  );
});

test("valida UUIDs e rejeita identificadores manipulados", () => {
  assert.equal(isUuid("2a1bd6f5-02c1-4c41-a9e1-1a8eedc72aa4"), true);
  assert.equal(isUuid("../../outro-usuario"), false);
  assert.equal(isUuid("not-a-uuid"), false);
});

test("ações autenticam no servidor e derivam o proprietário da sessão", async () => {
  const [actions, session, repository, orders, dashboard] = await Promise.all([
    readFile("src/app/minha-conta/actions.ts", "utf8"),
    readFile("src/lib/server/auth-session.ts", "utf8"),
    readFile("src/lib/customer-account/repository.ts", "utf8"),
    readFile("src/app/minha-conta/pedidos/page.tsx", "utf8"),
    readFile("src/components/account/account-dashboard.tsx", "utf8"),
  ]);

  assert.match(actions, /^"use server";/u);
  assert.match(actions, /requireCustomerAccountSession\(\)/gu);
  assert.match(actions, /session\.user\.id/gu);
  assert.doesNotMatch(actions, /formData\.get\("userId"\)/u);
  assert.match(session, /requireSession\("\/minha-conta"\)/u);
  assert.match(repository, /eq\(customerAddresses\.userId, userId\)/u);
  assert.match(repository, /pg_advisory_xact_lock/u);
  assert.doesNotMatch(orders, /pedido fictício|venda fictícia/iu);
  assert.doesNotMatch(
    `${actions}\n${dashboard}`,
    /DATABASE_URL|BETTER_AUTH_SECRET|password|accessToken/u,
  );
});
