import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

import {
  MelhorEnvioClient,
  MelhorEnvioError,
  type OAuthTokens,
} from "../src/lib/shipping/melhor-envio-client";
import {
  aggregateShippingOptions,
  buildShippingVolumes,
  type ShippingLineForQuote,
} from "../src/lib/shipping/packing";
import { FixedWindowRateLimiter } from "../src/lib/shipping/rate-limit";
import {
  formatBrazilianPostalCode,
  normalizeBrazilianPostalCode,
  parseShippingQuoteRequest,
} from "../src/lib/shipping/validation";

const line: ShippingLineForQuote = {
  productId: "product-1",
  variationId: "variation-1",
  quantity: 3,
  unitPriceInCents: 12_345,
  profile: {
    productId: "product-1",
    variationId: null,
    itemWeightGrams: 200,
    packageWeightGrams: 250,
    packageHeightCm: 10,
    packageWidthCm: 20,
    packageLengthCm: 30,
    shipsSeparately: false,
    unitsPerPackage: 2,
  },
};

const config = {
  environment: "sandbox" as const,
  clientId: "client-id",
  clientSecret: "client-secret",
  appName: "COLLAB Lumiar",
  technicalEmail: "tecnico@example.invalid",
};

test("CEP brasileiro é normalizado sem aceitar formato ou destino arbitrário", () => {
  assert.equal(normalizeBrazilianPostalCode("28680-000"), "28680000");
  assert.equal(formatBrazilianPostalCode("28680000"), "28680-000");
  assert.throws(() => normalizeBrazilianPostalCode("https://example.com"));
  assert.throws(() => normalizeBrazilianPostalCode("00000-000"));
});

test("requisição aceita apenas IDs, quantidade e CEP, ignorando preço do navegador", () => {
  const parsed = parseShippingQuoteRequest({
    postalCode: "28680-000",
    items: [
      {
        productId: "product-1",
        variationId: "variation-1",
        quantity: 2,
        priceInCents: 1,
        shippingPriceInCents: 1,
      },
    ],
    originPostalCode: "99999-999",
  });
  assert.deepEqual(parsed, {
    postalCode: "28680000",
    items: [
      { productId: "product-1", variationId: "variation-1", quantity: 2 },
    ],
  });
});

test("embalagem respeita quantidade e capacidade sem somar dimensões", () => {
  const volumes = buildShippingVolumes([line]);
  assert.equal(volumes.length, 2);
  assert.deepEqual(volumes[0], {
    height: 10,
    width: 20,
    length: 30,
    weight: 0.25,
    insurance_value: 246.9,
  });
  assert.deepEqual(volumes[1], {
    height: 10,
    width: 20,
    length: 30,
    weight: 0.25,
    insurance_value: 123.45,
  });
  const separate = buildShippingVolumes([
    { ...line, profile: { ...line.profile, shipsSeparately: true } },
  ]);
  assert.equal(separate.length, 3);
});

test("grupos de origem só mantêm serviços comuns e agregam custo/prazo", () => {
  const options = aggregateShippingOptions([
    {
      packageCount: 2,
      options: [
        {
          id: "1:2",
          serviceName: "Serviço",
          carrierName: "Transportadora",
          priceInCents: 1_000,
          deliveryTimeInDays: 3,
        },
      ],
    },
    {
      packageCount: 1,
      options: [
        {
          id: "1:2",
          serviceName: "Serviço",
          carrierName: "Transportadora",
          priceInCents: 500,
          deliveryTimeInDays: 5,
        },
      ],
    },
  ]);
  assert.deepEqual(options, [
    {
      id: "1:2",
      serviceName: "Serviço",
      carrierName: "Transportadora",
      priceInCents: 1_500,
      deliveryTimeInDays: 5,
      packageCount: 3,
    },
  ]);
});

test("cliente usa endpoint fixo de sandbox e somente preço/prazo customizados", async () => {
  let observedUrl = "";
  const client = new MelhorEnvioClient(
    config,
    {
      load: async () => ({ accessToken: "access", refreshToken: "refresh" }),
      save: async () => undefined,
    },
    async (input, init) => {
      observedUrl = String(input);
      assert.equal(init?.method, "POST");
      assert.equal(init?.redirect, "error");
      return Response.json([
        {
          id: 2,
          name: "Serviço oficial",
          price: "1.00",
          custom_price: "19.90",
          delivery_time: 1,
          custom_delivery_time: 4,
          company: { id: 1, name: "Transportadora" },
        },
        {
          id: 3,
          name: "Sem valor customizado",
          price: "2.00",
          delivery_time: 2,
          company: { id: 1, name: "Transportadora" },
        },
      ]);
    },
  );
  const result = await client.quote({
    originPostalCode: "28680000",
    destinationPostalCode: "20040002",
    volumes: buildShippingVolumes([line]),
  });
  assert.equal(
    observedUrl,
    "https://sandbox.melhorenvio.com.br/api/v2/me/shipment/calculate",
  );
  assert.deepEqual(result, [
    {
      id: "1:2",
      serviceName: "Serviço oficial",
      carrierName: "Transportadora",
      priceInCents: 1_990,
      deliveryTimeInDays: 4,
    },
  ]);
});

test("token expirado é renovado uma vez, persistido e a cotação é repetida", async () => {
  const calls: string[] = [];
  let saved: OAuthTokens | undefined;
  const client = new MelhorEnvioClient(
    config,
    {
      load: async () => ({ accessToken: "expired", refreshToken: "refresh" }),
      save: async (tokens) => {
        saved = tokens;
      },
    },
    async (input) => {
      calls.push(String(input));
      if (calls.length === 1) return new Response(null, { status: 401 });
      if (calls.length === 2) {
        return Response.json({
          access_token: "renewed",
          refresh_token: "rotated",
        });
      }
      return Response.json([]);
    },
  );
  await client.quote({
    originPostalCode: "28680000",
    destinationPostalCode: "20040002",
    volumes: buildShippingVolumes([line]),
  });
  assert.deepEqual(saved, {
    accessToken: "renewed",
    refreshToken: "rotated",
  });
  assert.equal(calls.length, 3);
  assert.match(calls[1], /\/oauth\/token$/u);
});

test("renovação falha fechada quando o token não pode ser armazenado", async () => {
  let calls = 0;
  const client = new MelhorEnvioClient(
    config,
    {
      load: async () => ({ accessToken: "expired", refreshToken: "refresh" }),
      save: async () => {
        throw new Error("storage unavailable");
      },
    },
    async () => {
      calls += 1;
      return calls === 1
        ? new Response(null, { status: 401 })
        : Response.json({
            access_token: "renewed",
            refresh_token: "rotated",
          });
    },
  );
  await assert.rejects(
    client.quote({
      originPostalCode: "28680000",
      destinationPostalCode: "20040002",
      volumes: buildShippingVolumes([line]),
    }),
    (error: unknown) =>
      error instanceof MelhorEnvioError &&
      error.code === "TOKEN_STORAGE_REQUIRED",
  );
});

test("limite local bloqueia excesso e reabre após a janela", () => {
  const limiter = new FixedWindowRateLimiter(2, 1_000);
  assert.equal(limiter.allow("client", 0), true);
  assert.equal(limiter.allow("client", 1), true);
  assert.equal(limiter.allow("client", 2), false);
  assert.equal(limiter.allow("client", 1_000), true);
});

test("rota de cotação não aceita URL, preço ou token enviados pelo navegador", async () => {
  const route = await readFile(
    path.join(process.cwd(), "src/app/api/storefront/shipping/quote/route.ts"),
    "utf8",
  );
  const server = await readFile(
    path.join(process.cwd(), "src/lib/server/shipping.ts"),
    "utf8",
  );
  assert.doesNotMatch(
    route,
    /priceInCents|accessToken|clientSecret|fetch\(.*url/iu,
  );
  assert.match(server, /unitPriceInCents/iu);
  assert.match(server, /MELHOR_ENVIO_ORIGIN_POSTAL_CODE/u);
});
