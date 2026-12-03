import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

async function until(check, label) {
  const deadline = Date.now() + 18_000;
  while (Date.now() < deadline) {
    try {
      const value = await check();
      if (value) return value;
    } catch {
      // A navegação pode trocar o contexto JavaScript entre consultas.
    }
    await delay(100);
  }
  throw new Error(`Tempo esgotado na verificação: ${label}.`);
}

async function connectPage(port) {
  const target = await until(async () => {
    const response = await fetch(`http://127.0.0.1:${port}/json/list`);
    return (await response.json()).find(({ type }) => type === "page");
  }, "página do navegador");
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });
  let id = 0;
  const commands = new Map();
  socket.addEventListener("message", ({ data }) => {
    const response = JSON.parse(data);
    const command = commands.get(response.id);
    if (!command) return;
    commands.delete(response.id);
    clearTimeout(command.timeout);
    if (response.error) command.reject(new Error(response.error.message));
    else command.resolve(response.result);
  });
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const number = ++id;
      const timeout = setTimeout(() => {
        commands.delete(number);
        reject(new Error(`Comando de navegador expirado: ${method}.`));
      }, 8_000);
      commands.set(number, { resolve, reject, timeout });
      socket.send(JSON.stringify({ id: number, method, params }));
    });
  return {
    send,
    async evaluate(expression) {
      const response = await send("Runtime.evaluate", {
        expression,
        awaitPromise: true,
        returnByValue: true,
      });
      if (response.exceptionDetails)
        throw new Error("Falha no script de teste do navegador.");
      return response.result.value;
    },
    async close() {
      await Promise.race([
        send("Browser.close").catch(() => undefined),
        delay(400),
      ]);
      socket.close();
    },
  };
}

async function verifyPasswordFlow({
  flow,
  visit,
  layout,
  storeSession,
  evaluate,
  send,
  click,
}) {
  const fill = (name, value) =>
    evaluate(`(() => {
      const field = document.querySelector(${JSON.stringify(`input[name="${name}"]`)});
      if (!field) return false;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(field, ${JSON.stringify(value)});
      field.dispatchEvent(new Event("input", {bubbles: true}));
      return true;
    })()`);
  const fieldState = (name) =>
    evaluate(`(() => {
      const field = document.querySelector(${JSON.stringify(`input[name="${name}"]`)});
      const button = field?.parentElement?.querySelector("button");
      return field && button && {type: field.type, label: button.getAttribute("aria-label"), control: button.getAttribute("aria-controls") === field.id, submits: button.type !== "button", length: field.value.length};
    })()`);
  async function toggle(name, byKeyboard = false) {
    await evaluate(`(() => {
      const field = document.querySelector(${JSON.stringify(`input[name="${name}"]`)});
      const button = field?.parentElement?.querySelector("button");
      button.focus();
      if (!${byKeyboard}) button.click();
    })()`);
    if (byKeyboard) {
      await send("Page.bringToFront");
      assert.ok(
        await evaluate(
          'document.activeElement?.getAttribute("aria-controls") != null',
        ),
      );
      const space = {
        key: " ",
        code: "Space",
        windowsVirtualKeyCode: 32,
        nativeVirtualKeyCode: 32,
      };
      await send("Input.dispatchKeyEvent", {
        ...space,
        type: "keyDown",
        text: " ",
        unmodifiedText: " ",
      });
      await send("Input.dispatchKeyEvent", { ...space, type: "keyUp" });
    }
  }
  async function verifyVisibility(name, value, byKeyboard = false) {
    assert.ok(await fill(name, value));
    assert.deepEqual(await fieldState(name), {
      type: "password",
      label: "Mostrar senha",
      control: true,
      submits: false,
      length: value.length,
    });
    await until(async () => {
      if ((await fieldState(name))?.type === "text") return true;
      await toggle(name);
      return (await fieldState(name))?.type === "text";
    }, "mostrar senha");
    assert.deepEqual(await fieldState(name), {
      type: "text",
      label: "Ocultar senha",
      control: true,
      submits: false,
      length: value.length,
    });
    await toggle(name, byKeyboard);
    await until(
      async () => (await fieldState(name))?.type === "password",
      "ocultar senha",
    );
    assert.equal((await fieldState(name))?.length, value.length);
  }
  const publicStatus = (text) =>
    evaluate(
      `document.querySelector("main")?.textContent.includes(${JSON.stringify(text)})`,
    );
  const submit = () => click("main form button[type=submit]");

  await visit("/entrar");
  await layout();
  await verifyVisibility("password", flow.legacyPassword, true);
  await visit("/redefinir-senha?token=fixture");
  await layout();
  await verifyVisibility("password", flow.nextPassword);
  await verifyVisibility("passwordConfirmation", flow.legacyPassword);
  await until(
    () => publicStatus("4 de 4 requisitos atendidos"),
    "requisitos em tempo real",
  );
  await until(submit, "enviar redefinição inválida");
  await until(
    () => publicStatus("As senhas não coincidem."),
    "mensagem no campo de confirmação",
  );
  assert.ok(
    await evaluate(
      'document.querySelector(\'input[name="passwordConfirmation"]\').getAttribute("aria-invalid") === "true"',
    ),
  );

  await visit("/admin/seguranca", undefined, "/entrar");
  await storeSession(flow.customerCookie);
  await visit("/admin/seguranca", undefined, "/minha-conta");
  await storeSession(flow.adminCookie);
  await visit("/admin/seguranca", "Alterar senha");
  await layout();
  await verifyVisibility("currentPassword", flow.wrongPassword);
  await verifyVisibility("password", flow.nextPassword);
  await verifyVisibility("passwordConfirmation", flow.nextPassword);
  await until(submit, "enviar senha atual incorreta");
  await until(
    () => publicStatus("A senha atual está incorreta."),
    "verificação da senha atual",
  );

  assert.ok(await fill("currentPassword", flow.browserPassword));
  await until(submit, "salvar senha autorizada");
  await until(
    () => publicStatus("Senha alterada com sucesso."),
    "confirmação de alteração",
  );
  await until(
    () =>
      evaluate(
        'Array.from(document.querySelectorAll("main input")).every(input => input.value === "" && input.type === "password")',
      ),
    "campos limpos",
  );
  await visit("/admin/seguranca", "Alterar senha");
}

export async function runBrowserJourney(input) {
  const db = new URL(input.databaseUrl);
  assert.equal(db.hostname, "127.0.0.1");
  assert.equal(db.username, "collab_test_runner");
  assert.equal(db.pathname, "/collab_test_catalog");
  assert.notEqual(db.port, "55432");
  assert.equal(process.env.DATABASE_ENVIRONMENT, "test");
  assert.equal(process.env.MIGRATION_TARGET, "isolated-postgres");
  assert.match(
    process.env.COLLAB_NEXT_DIST_DIR ?? "",
    /^\.next-performance-[a-z0-9-]+$/u,
  );
  const reservation = createServer().listen(0, "127.0.0.1");
  await once(reservation, "listening");
  const { port } = reservation.address();
  await new Promise((resolve, reject) =>
    reservation.close((error) => (error ? reject(error) : resolve())),
  );
  // Next normaliza o endereço de loopback para localhost na URL da requisição.
  const origin = `http://localhost:${port}`;
  const tempRoot = await realpath(tmpdir());
  const profile = await mkdtemp(path.join(tempRoot, "collab-e2e-browser-"));
  let browser, next, page;
  let startupOutput = "";
  try {
    next = spawn(
      process.execPath,
      [
        "node_modules/next/dist/bin/next",
        "start",
        "-H",
        "127.0.0.1",
        "-p",
        String(port),
      ],
      {
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
        env: {
          ...process.env,
          NODE_ENV: "production",
          DATABASE_URL: input.databaseUrl,
          BETTER_AUTH_SECRET: input.sessionSecret,
          BETTER_AUTH_URL: "https://collab-e2e.invalid",
          CATALOG_DATA_SOURCE: "demo",
          AUTH_EMAIL_PROVIDER: "disabled",
          AUTH_PUBLIC_SIGNUP_ENABLED: "false",
          MERCADO_PAGO_CHECKOUT_ENABLED: "false",
          INSTAGRAM_ACCESS_TOKEN: "",
          INSTAGRAM_USER_ID: "",
          MELHOR_ENVIO_ENVIRONMENT: "",
          MEDIA_STORAGE_MODE: "",
        },
      },
    );
    for (const stream of [next.stdout, next.stderr]) {
      stream.on("data", (chunk) => {
        startupOutput = (startupOutput + chunk.toString()).slice(-2000);
      });
    }
    await until(
      async () =>
        (
          await fetch(`${origin}/politica-de-privacidade`, {
            signal: AbortSignal.timeout(1800),
          })
        ).ok,
      "Next isolado",
    ).catch((error) => {
      const startupLines = startupOutput
        .split(/\r?\n/u)
        .filter((line) =>
          /Ready in|Starting|EADDRINUSE|production build|using (a|an) build/u.test(
            line,
          ),
        );
      throw new Error(
        `Next isolado indisponível (exit=${next.exitCode ?? "ativo"}). ${startupLines.join(" ")}`,
        { cause: error },
      );
    });
    browser = spawn(
      process.env.COLLAB_E2E_BROWSER,
      [
        "--headless=new",
        "--disable-gpu",
        "--hide-scrollbars",
        "--no-first-run",
        "--disable-background-networking",
        "--host-resolver-rules=MAP localhost 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
        "--no-proxy-server",
        "--remote-debugging-address=127.0.0.1",
        "--remote-debugging-port=0",
        `--user-data-dir=${profile}`,
        "about:blank",
      ],
      { windowsHide: true, stdio: "ignore" },
    );
    const portFile = await until(
      () => readFile(path.join(profile, "DevToolsActivePort"), "utf8"),
      "Edge/Chromium",
    );
    const debugPort = portFile.split(/\r?\n/u)[0];
    assert.match(debugPort, /^\d+$/u);
    page = await connectPage(debugPort);
    const { send, evaluate } = page;
    const match = (selector, text) =>
      evaluate(
        `document.querySelector(${JSON.stringify(selector)})?.textContent.includes(${JSON.stringify(text)})`,
      );
    const visit = async (href, text, destination = href.split("?")[0]) => {
      const result = await send("Page.navigate", { url: origin + href });
      assert.ok(!result.errorText, href);
      await until(
        async () =>
          (await evaluate(
            `document.readyState === 'complete' && location.pathname === ${JSON.stringify(destination)}`,
          )) &&
          (!text || (await match("main", text))),
        href,
      );
    };
    const click = (selector) =>
      evaluate(
        `(()=>{ const e=document.querySelector(${JSON.stringify(selector)}); if(e && !e.disabled){e.click(); return true;} return false; })()`,
      );
    const layoutIssues = [];
    const layout = async () => {
      for (const width of [320, 768, 1280]) {
        await send("Emulation.setDeviceMetricsOverride", {
          width,
          height: 920,
          deviceScaleFactor: 1,
          mobile: width === 320,
        });
        const metrics = await evaluate(
          `new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>{
            const viewport = document.documentElement.clientWidth;
            const overflow = [...document.querySelectorAll('main *')].filter(element=>{
              const bounds = element.getBoundingClientRect();
              return bounds.right > viewport && !element.closest('[class~="overflow-x-auto"]');
            }).slice(0,12).map(element=>[element.tagName, element.getAttribute('class'), Math.round(element.getBoundingClientRect().right)]);
            resolve({visibleWidth:innerWidth,viewport,scrollWidth:document.documentElement.scrollWidth,route:location.pathname,overflow});
          })))`,
        );
        if (
          metrics.visibleWidth !== width ||
          metrics.scrollWidth > metrics.viewport
        ) {
          layoutIssues.push(
            `${metrics.route}: overflow horizontal a ${width}px (${metrics.scrollWidth}px): ${JSON.stringify(metrics.overflow)}`,
          );
        }
      }
    };
    const storeSession = async (cookie) => {
      await send("Network.clearBrowserCookies");
      if (!cookie) return;
      const separator = cookie.indexOf("=");
      const result = await send("Network.setCookie", {
        name: cookie.slice(0, separator),
        value: cookie.slice(separator + 1),
        url: origin,
        secure: true,
        httpOnly: true,
        sameSite: "Lax",
      });
      assert.ok(result.success, "Sessão da fixture não aceita pelo navegador.");
    };
    await send("Page.enable");
    if (input.passwordFlow) {
      await verifyPasswordFlow({
        flow: input.passwordFlow,
        visit,
        layout,
        storeSession,
        evaluate,
        send,
        click,
      });
      assert.deepEqual(layoutIssues, []);
      return;
    }
    await visit("/");
    assert.ok(
      await evaluate(
        "document.querySelector('a.skip-link')?.hash === '#conteudo' && Boolean(document.querySelector('main#conteudo'))",
      ),
      "Atalho de teclado para o conteúdo principal.",
    );
    await layout();
    await visit("/produtos");
    await layout();
    await visit("/categorias/ceramica");
    await layout();
    await visit("/produtos/caneca-horizonte", "Caneca Horizonte");
    await layout();
    const variation = await evaluate(
      "document.querySelector('#comprar select option:nth-child(2)')?.value",
    );
    assert.ok(variation);
    await evaluate(
      `(()=>{const s=document.querySelector('#comprar select');s.value=${JSON.stringify(variation)};s.dispatchEvent(new Event('change',{bubbles:true}));})()`,
    );
    assert.equal(
      await evaluate("document.querySelector('#comprar select').value"),
      variation,
    );
    await until(
      () => click('#comprar button[aria-pressed="false"]'),
      "favoritar peça",
    );
    const products = await until(
      () =>
        evaluate(
          "JSON.parse(localStorage.getItem('collab:favorites:v1')||'[]').length && JSON.parse(localStorage.getItem('collab:favorites:v1'))",
        ),
      "persistência do favorito",
    );
    await visit("/favoritos", "Caneca Horizonte");
    await until(
      () => click('main button[aria-pressed="true"]'),
      "remover favorito",
    );
    await until(
      () =>
        evaluate(
          "JSON.parse(localStorage.getItem('collab:favorites:v1')||'[]').length === 0",
        ),
      "favoritos vazios",
    );
    await visit("/carrinho", "Seu carrinho está vazio");
    // O catálogo demo tem estoque zero. Injeta uma revalidação sintética
    // somente no navegador para exercitar o carrinho sem alterar essa regra.
    const fixture = { productId: products[0], variationId: variation };
    const product = await evaluate(
      `fetch('/api/storefront/commerce',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({cart:[],favoriteProductIds:${JSON.stringify(products)}})}).then(r=>r.json()).then(r=>r.favorites[0])`,
    );
    assert.ok(product);
    const responseFixture = await send(
      "Page.addScriptToEvaluateOnNewDocument",
      {
        source: `(()=>{const original=fetch; const ready = new Promise(resolve=>{window.releaseCommerceFixture=resolve;}); window.fetch=async (url,init)=>{
        if(new URL(url,location.href).pathname !== '/api/storefront/commerce') return original(url,init);
        await ready;
        const product = ${JSON.stringify(product)};
        const cart = JSON.parse(init.body).cart.map(line=>({...line,requestedQuantity:line.quantity,status:'available',message:null,product,
          variation:{id:line.variationId,label:'Variação sintética',availableQuantity:5,priceInCents:15000,isDefault:true,color:null,size:null},
          unitPriceInCents:15000,subtotalInCents:15000*line.quantity}));
        return Response.json({cart,favorites:[],unavailableFavoriteProductIds:[],itemCount:cart.reduce((s,l)=>s+l.quantity,0),
          subtotalInCents:cart.reduce((s,l)=>s+l.subtotalInCents,0)});
      };})()`,
      },
    );
    await evaluate(
      `localStorage.setItem('collab:cart:v1',${JSON.stringify(JSON.stringify([{ ...fixture, quantity: 1 }]))})`,
    );
    await visit("/carrinho", "Atualizando preços e disponibilidade");
    await evaluate("window.releaseCommerceFixture()");
    await until(
      () => match("main", "Variação sintética"),
      "carrinho atualizado",
    );
    await layout();
    await until(
      () => click('main button[aria-label^="Aumentar quantidade"]'),
      "aumentar quantidade",
    );
    await until(
      () => match("main aside strong", "300,00"),
      "subtotal recalculado",
    );
    assert.ok(
      await evaluate(
        "(()=>{const button=[...document.querySelectorAll('main button')].find(b=>b.textContent.trim()==='Finalizar compra');if(!button || button.disabled) return false;button.click();return true;})()",
      ),
    );
    await until(
      () =>
        match(
          'main aside > p[aria-live="polite"]',
          "Nenhum pedido ou pagamento foi criado",
        ),
      "checkout real bloqueado",
    );
    await evaluate(
      "Array.from(document.querySelectorAll('main button')).find(b=>b.textContent.trim()==='Remover')?.click()",
    );
    await until(
      () => match("main", "Seu carrinho está vazio"),
      "remoção do carrinho",
    );
    await send("Page.removeScriptToEvaluateOnNewDocument", {
      identifier: responseFixture.identifier,
    });

    await visit("/admin", null, "/entrar");
    assert.ok(
      await evaluate(
        "['email','password'].every(type=>[...document.querySelectorAll('main input[type='+type+']')].some(input=>[...(input.labels||[])].some(label=>label.textContent.trim())))",
      ),
      "E-mail e senha com rótulos no formulário de login.",
    );
    await storeSession(input.otherCookie);
    await visit("/admin", null, "/minha-conta");
    await visit(`/minha-conta/pedidos/${input.orderId}`, "não virou trilha");
    await storeSession(input.buyerCookie);
    await visit("/minha-conta", "Casa");
    await layout();
    await visit("/minha-conta/pedidos", "Entregue");
    await visit(`/minha-conta/pedidos/${input.orderId}`, "Entregue");
    await layout();
    await storeSession(input.adminCookie);
    for (const [route, text] of [
      ["/admin", null],
      ["/admin/categorias", "Pedidos Isolados"],
      [`/admin/produtos/${input.productId}`, "Peça para Pedido Isolado"],
      ["/admin/estoque", "Estoque"],
      [`/admin/pedidos/${input.orderId}`, "Notificações"],
      ["/admin/financeiro", "Operação e repasses"],
      ["/admin/fiscal", "Fiscal"],
    ]) {
      await visit(route, text);
      await layout();
    }
    await storeSession(null);
    const policies = [
      "/politica-de-privacidade",
      "/termos-de-uso",
      "/trocas-e-devolucoes",
      "/politica-de-entrega",
      "/politica-de-cookies",
      "/atendimento",
    ];
    for (const route of policies) {
      await visit(route, "Versão preliminar");
      await layout();
      assert.ok(
        await evaluate(
          `${JSON.stringify(policies)}.every(href=>document.querySelector('footer a[href="'+href+'"]'))`,
        ),
      );
    }
    await until(
      () => click('footer a[href="/termos-de-uso"]'),
      "link institucional do rodapé",
    );
    await until(
      () => evaluate("location.pathname === '/termos-de-uso'"),
      "navegação do rodapé",
    );
    assert.deepEqual(layoutIssues, [], "Larguras responsivas no navegador.");
    console.log(
      "[browser:e2e] Vitrine, carrinho simulado, favoritos, cliente, ADMIN e páginas legais aprovados em 320/768/1280 px.",
    );
  } finally {
    await page?.close();
    for (const child of [browser, next]) {
      if (child?.pid && child.exitCode === null) {
        const ended = once(child, "exit");
        child.kill();
        await Promise.race([ended, delay(1500)]);
      }
    }
    const target = await realpath(profile);
    if (
      path.dirname(target) === tempRoot &&
      path.basename(target).startsWith("collab-e2e-browser-")
    ) {
      await rm(target, {
        recursive: true,
        force: true,
        maxRetries: 4,
        retryDelay: 250,
      });
    }
  }
}
