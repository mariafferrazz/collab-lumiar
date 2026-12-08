import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { request } from "node:http";
import { createServer } from "node:net";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const builds = path.join(root, ".collab-showcase");
const latest = path.join(builds, "latest");
const nextCli = path.join(root, "node_modules/next/dist/bin/next");

const sharedSources = [
  "package.json",
  "package-lock.json",
  "tsconfig.json",
  "public/brand/collab-logo.png",
  "public/images/collab-hero-poster.webp",
  "src/app/layout.tsx",
  "src/app/favicon.ico",
  "src/app/globals.css",
  "src/app/not-found.tsx",
  "src/app/page.tsx",
  "src/app/artistas/page.tsx",
  "src/app/artistas/[slug]/page.tsx",
  "src/app/categorias/page.tsx",
  "src/app/categorias/[slug]/page.tsx",
  "src/app/produtos/page.tsx",
  "src/app/produtos/[slug]/page.tsx",
  "src/app/favoritos/page.tsx",
  "src/app/atendimento/page.tsx",
  "src/app/politica-de-cookies/page.tsx",
  "src/app/politica-de-entrega/page.tsx",
  "src/app/politica-de-privacidade/page.tsx",
  "src/app/termos-de-uso/page.tsx",
  "src/app/trocas-e-devolucoes/page.tsx",
  "src/app/api/storefront/commerce/route.ts",
  "src/components/artist",
  "src/components/brand",
  "src/components/catalog",
  "src/components/commerce",
  "src/components/layout",
  "src/components/product",
  "src/components/shipping/shipping-quote-calculator.tsx",
  "src/components/ui",
  "src/components/instagram-preview.tsx",
  "src/data/catalog.ts",
  "src/data/institutional-content.ts",
  "src/data/institutional-navigation.ts",
  "src/lib/catalog/demo-catalog.ts",
  "src/lib/catalog/public-query.ts",
  "src/lib/catalog/source-config.ts",
  "src/lib/commerce",
  "src/lib/format.ts",
  "src/lib/shipping/validation.ts",
  "src/types",
];

const replacements = {
  "next.config.ts": "next.config.ts",
  "cart-page.tsx": "src/app/carrinho/page.tsx",
  "catalog.ts": "src/lib/server/catalog.ts",
  "instagram.ts": "src/lib/server/instagram.ts",
  Dockerfile: "Dockerfile",
  "dockerignore.txt": ".dockerignore",
  "railway.json": "railway.json",
};

// Repassa opções do sistema operacional, sem carregar o ambiente da loja.
const environment = Object.fromEntries(
  Object.entries(process.env).filter(([name]) =>
    /^(path|systemroot|windir|comspec|pathext|temp|tmp|tmpdir|home|userprofile|localappdata|appdata)$/i.test(
      name,
    ),
  ),
);
environment.NEXT_TELEMETRY_DISABLED = "1";
environment.COLLAB_SHOWCASE_WORKSPACE_ROOT = root;

function copy(source, destination) {
  mkdirSync(path.dirname(destination), { recursive: true });
  cpSync(source, destination, { recursive: true, dereference: true });
}

function runNext(directory, args) {
  const result = spawnSync(process.execPath, [nextCli, ...args], {
    cwd: directory,
    env: environment,
    stdio: "inherit",
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error("O comando Next da vitrine falhou.");
}

function build() {
  mkdirSync(builds, { recursive: true });
  const release = mkdtempSync(path.join(builds, "release-"));
  for (const source of sharedSources) {
    copy(path.join(root, source), path.join(release, source));
  }
  for (const [source, destination] of Object.entries(replacements)) {
    copy(
      path.join(root, "scripts/showcase", source),
      path.join(release, destination),
    );
  }
  writeFileSync(
    path.join(release, "src/lib/demo-showcase.ts"),
    "export const isDemoShowcase = true;\n",
  );
  writeFileSync(
    path.join(release, "src/data/delivery-contact.ts"),
    "export const deliveryContact: { pickupAddress: string; whatsapp: { label: string; href: string } } | undefined = undefined;\n",
  );
  const packageFile = path.join(release, "package.json");
  const manifest = JSON.parse(readFileSync(packageFile, "utf8"));
  manifest.engines = { node: "24.x" };
  manifest.scripts = {
    build: "next build",
    start: "next start --hostname 0.0.0.0",
  };
  writeFileSync(packageFile, `${JSON.stringify(manifest, null, 2)}\n`);

  const directory = mkdtempSync(path.join(builds, "build-"));
  copy(release, directory);
  runNext(directory, ["build"]);
  writeFileSync(latest, path.basename(directory));
  console.log("Build isolado:", directory);
  console.log("Pacote de publicação:", release);
}

function builtDirectory() {
  const name = readFileSync(latest, "utf8").trim();
  assert.match(name, /^build-[A-Za-z0-9]+$/u);
  return path.join(builds, name);
}

async function test(directory) {
  const routeManifest = JSON.parse(
    readFileSync(
      path.join(directory, ".next/server/app-paths-manifest.json"),
      "utf8",
    ),
  );
  assert.deepEqual(
    Object.keys(routeManifest)
      .filter((route) => route.endsWith("/route"))
      .sort(),
    ["/api/storefront/commerce/route", "/favicon.ico/route"],
  );
  const reservation = createServer();
  await new Promise((resolve, reject) => {
    reservation.once("error", reject);
    reservation.listen(0, "127.0.0.1", resolve);
  });
  const { port } = reservation.address();
  await new Promise((resolve) => reservation.close(resolve));
  const origin = `http://127.0.0.1:${port}`;
  const server = spawn(
    process.execPath,
    [nextCli, "start", "--hostname", "127.0.0.1"],
    {
      cwd: directory,
      env: { ...environment, PORT: String(port) },
      stdio: "inherit",
    },
  );
  try {
    let ready = false;
    for (let attempt = 0; attempt < 50 && server.exitCode === null; attempt++) {
      const responding = await fetch(origin, {
        signal: AbortSignal.timeout(5000),
      })
        .then(async (response) => {
          await response.text();
          return response.ok;
        })
        .catch(() => false);
      if (responding) {
        ready = true;
        break;
      }
      await delay(200);
    }
    assert.ok(ready, "O servidor da vitrine não iniciou.");

    const pages = [
      ["/", "Vitrine demonstrativa"],
      ["/produtos?q=caneca", "Caneca Horizonte"],
      ["/produtos?disponibilidade=in-stock", "Caneca Horizonte"],
      ["/produtos?disponibilidade=out-of-stock", "Vaso Neblina"],
      [
        "/produtos/caneca-horizonte",
        "Caneca Horizonte",
        "Imagem ainda não disponível",
      ],
      ["/categorias", "Cerâmica"],
      ["/categorias/ceramica", "Cerâmica"],
      ["/artistas", "Ana Bruma"],
      ["/artistas/ana-bruma", "Ana Bruma", "Imagem ainda não disponível"],
      ["/favoritos", "Peças para rever"],
      ["/carrinho", "Suas escolhas"],
      ["/atendimento", "Atendimento"],
      ["/politica-de-cookies", "Política de cookies"],
      ["/politica-de-entrega", "Política de entrega"],
      ["/politica-de-privacidade", "Política de privacidade"],
      ["/termos-de-uso", "Termos de uso"],
      ["/trocas-e-devolucoes", "Trocas e devoluções"],
    ];
    for (const [route, ...expectedTexts] of pages) {
      const response = await fetch(origin + route);
      assert.equal(response.status, 200, route);
      assert.match(response.headers.get("x-robots-tag") ?? "", /noindex/);
      const html = await response.text();
      assert.doesNotMatch(html, /href="\/sobre(?:["/?#])/u);
      if (route === "/") {
        assert.match(html, /<title>COLLAB Lumiar<\/title>/u);
        assert.match(html, /href="\/favicon\.ico(?:["?])/u);
        assert.ok(html.includes("/images/collab-hero-poster.webp"));
      }
      for (const expected of expectedTexts) {
        assert.ok(html.includes(expected), `${route} deve conter ${expected}`);
      }
      assert.doesNotMatch(
        html,
        /\/images\/(?:artistas-coletivo|hero-serra|produtos\/(?:ceramica-serra|papel-gravura|textil-rios))\.webp/u,
        `${route} referencia uma imagem demonstrativa indisponível`,
      );
      assert.ok(
        !/href="\/(?:minha-conta|entrar|cadastro|admin)(?:["/?])/u.test(html),
        `${route} contém um link para uma rota privada`,
      );
    }

    const image = await fetch(`${origin}/images/collab-hero-poster.webp`);
    assert.equal(image.status, 200);
    assert.match(image.headers.get("content-type") ?? "", /^image\/webp/u);
    await image.arrayBuffer();

    const payload = {
      cart: [
        {
          productId: "demo-product-caneca-horizonte",
          variationId: "demo-variation-caneca-horizonte-0",
          quantity: 1,
        },
      ],
      favoriteProductIds: ["demo-product-caneca-horizonte"],
    };
    const commerce = await fetch(`${origin}/api/storefront/commerce`, {
      method: "POST",
      headers: { "content-type": "application/json", origin },
      body: JSON.stringify(payload),
    });
    assert.equal(commerce.status, 200);
    const cart = await commerce.json();
    assert.equal(cart.subtotalInCents, 11800);
    assert.equal(cart.favorites[0]?.slug, "caneca-horizonte");
    assert.equal(commerce.headers.get("set-cookie"), null);

    // O fetch normaliza o Host para o endereço de loopback.
    const https = await new Promise((resolve, reject) => {
      const body = JSON.stringify(payload);
      const proxyRequest = request(
        `${origin}/api/storefront/commerce`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "content-length": Buffer.byteLength(body),
            host: "vitrine.example.invalid",
            "x-forwarded-proto": "https",
            origin: "https://vitrine.example.invalid",
          },
        },
        (response) => {
          response.setEncoding("utf8");
          let data = "";
          response.on("data", (chunk) => {
            data += chunk;
          });
          response.once("error", reject);
          response.once("end", () =>
            resolve({ status: response.statusCode, body: data }),
          );
        },
      );
      proxyRequest.once("error", reject);
      proxyRequest.setTimeout(10000, () =>
        proxyRequest.destroy(new Error("Tempo excedido no teste HTTPS.")),
      );
      proxyRequest.end(body);
    });
    assert.equal(https.status, 200, "origem HTTPS no proxy");
    assert.equal(JSON.parse(https.body).subtotalInCents, 11800);

    const crossOrigin = await fetch(`${origin}/api/storefront/commerce`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "https://outro.invalid",
      },
      body: JSON.stringify(payload),
    });
    assert.equal(crossOrigin.status, 403);
    await crossOrigin.text();

    const unavailablePages = [
      "/sobre",
      "/admin",
      "/admin/produtos",
      "/minha-conta",
      "/entrar",
      "/cadastro",
      "/recuperar-senha",
      "/pagamento/retorno/sucesso",
      "/api/local-health",
      "/media/public/teste/original",
    ];
    const privatePosts = [
      "/api/auth/sign-up/email",
      "/api/auth/get-session",
      "/api/admin/media/upload",
      "/api/storefront/shipping/quote",
      "/api/storefront/checkout/mercado-pago",
      "/api/webhooks/mercado-pago",
    ];
    for (const route of [...unavailablePages, ...privatePosts]) {
      const response = await fetch(origin + route, {
        method: privatePosts.includes(route) ? "POST" : "GET",
        redirect: "manual",
      });
      assert.equal(response.status, 404, route);
      assert.equal(response.headers.get("set-cookie"), null);
      await response.text();
    }
    console.log(
      "Vitrine: páginas, imagem, carrinho, favoritos e rotas ausentes verificados.",
    );
  } finally {
    server.kill();
  }
}

const command = process.argv[2];
if (command === "build") {
  build();
} else if (command === "start") {
  runNext(builtDirectory(), [
    "start",
    "--hostname",
    "127.0.0.1",
    "--port",
    "3016",
  ]);
} else if (command === "test") {
  await test(builtDirectory());
} else {
  throw new Error("Use build, start ou test.");
}
