<p align="center">
  <img src="public/brand/collab-logo.png" alt="COLLAB LUMIAR" width="520" />
</p>

# COLLAB LUMIAR

E-commerce colaborativo para valorizar artistas e produtores da região de
Lumiar, Nova Friburgo (RJ), desenvolvido com Next.js, TypeScript e PostgreSQL.

> **Status:** código publicado como portfólio; aplicação comercial ainda não
> implantada. A vitrine usa fixtures identificadas no modo `demo` e o catálogo
> persistido apenas no ambiente local isolado. O painel possui autenticação real,
> mas não está disponível em produção. Não há catálogo definitivo, criação
> pública de pedidos, pagamentos ou contratação de frete.

## Navegação

- [Visão geral](#visão-geral)
- [Estado do produto](#estado-do-produto)
- [Capturas demonstrativas](#capturas-demonstrativas)
- [Tecnologias](#tecnologias)
- [Arquitetura](#arquitetura)
- [Banco de dados](#banco-de-dados)
- [Qualidade e segurança](#qualidade-e-segurança)
- [Execução local](#execução-local)
- [Roadmap](#roadmap)
- [Direitos de uso](#direitos-de-uso)

## Visão geral

A COLLAB LUMIAR nasce para reunir, apresentar e futuramente comercializar
produtos físicos criados por artistas e produtores regionais. O projeto combina
uma experiência editorial cuidadosa com uma base técnica preparada para catálogo,
estoque, logística e evolução segura do e-commerce.

### Problema de negócio

Artistas locais frequentemente divulgam seus trabalhos em canais fragmentados,
sem uma vitrine digital compartilhada, estrutura consistente de catálogo ou um
fluxo centralizado para descoberta e compra.

### Objetivos da solução

- oferecer uma vitrine digital coerente com a identidade da marca;
- destacar artistas, histórias, técnicas e materiais dos produtos;
- preparar catálogo e estoque com regras de integridade no banco de dados;
- evoluir pagamentos, frete e e-mail transacional sem expor credenciais;
- manter uma base testável, documentada e apropriada para operação comercial.

## Estado do produto

### Implementado

- estrutura Next.js com App Router e TypeScript estrito;
- identidade visual oficial responsiva e acessível em pt-BR;
- homepage, catálogo, detalhes de produto, artistas e páginas institucionais;
- conteúdo e imagens demonstrativos claramente identificados;
- componentes reutilizáveis de layout, produto, artista e estados vazios;
- preparação server-only da integração oficial do Instagram;
- schema Drizzle para catálogo, categorias, estoque, imagens, logística e
  endereços;
- migration SQL versionada, manifesto SHA-256, runner transacional e ledger;
- migration inicial aplicada no Railway development com backup e preflight;
- fundação Better Auth para cadastro, sessão, verificação e recuperação;
- adaptador Resend server-only e templates transacionais em HTML e texto;
- notificações administrativas de novo pedido e pagamento confirmado, com
  fila transacional, destinatárias configuráveis e envio desativado por padrão;
- WhatsApp administrativo preparado somente para pagamento confirmado, com
  duas entregas individuais na fila existente e ativação independente do Resend;
- painel administrativo protegido para artistas, categorias, produtos,
  variações, estoque, metadados de imagens e logística;
- módulo financeiro administrativo do site com custo do artista, precificação versionada,
  divisão igualitária, regras versionadas de encargos e validação explícita,
  revisado contra um clone descartável de backup antes da migration remota;
- precificação com frete separado e apuração documentada após aprovação fiscal.
  No TikTok Shop, o preço-base recebe acréscimo de 60% e a parcela de 60% do
  artista é protegida. Os encargos reduzem igualmente as duas parcelas de 20%;
- fluxo administrativo de aprovação fiscal com parecer contábil rastreável por revisão;
- estrutura fiscal administrativa preparada para configuração do emitente,
  classificação opcional de produtos, rascunhos vinculados a pedidos e trilha
  auditável, sem emissor conectado, cálculo tributário ou emissão habilitada;
- ambiente persistente de pré-visualização administrativa, isolado em
  PostgreSQL 18 local e com provisionamento seguro do primeiro `ADMIN`;
- vitrine integrada ao catálogo local persistido, com produtos publicados,
  artistas ativos, categorias hierárquicas, busca, filtros e paginação;
- prévia privada de rascunhos, preço público validado e revalidação após edições;
- reconciliação concluída do PostgreSQL local em volume novo, com backup
  restaurável, ledger canônico e volume original preservado para rollback;
- testes locais e integração real em PostgreSQL 18 descartável;
- armazenamento S3 compatível local, processamento Sharp, proxies privado e
  público, com a migration `0003` aplicada pelo runner protegido somente no
  PostgreSQL local após backup, restauração e ensaio descartável;
- carrinho e favoritos persistidos no navegador, com revalidação em lote de
  publicação, variação, preço público e estoque no servidor;
- área privada do cliente com perfil editável, endereços protegidos por
  proprietário, endereço principal consistente e navegação para pedidos;
- núcleo transacional de pedidos preparado em migration aditiva, com snapshots,
  reservas atômicas de estoque, idempotência, histórico e autorização por
  proprietário; a `0004` foi aplicada somente ao PostgreSQL local após backup,
  restauração e ensaio descartável;
- GitHub Actions, Gitleaks, Dependabot e política de segurança.

### Preparado, mas sem serviço real conectado

- integração server-only do Instagram, aguardando autorização oficial da conta;
- Better Auth e templates Resend, com envio real e cadastro público desabilitados;
- campos logísticos para futura integração oficial com Melhor Envio;
- variáveis e limites de segurança para futura integração com Mercado Pago;
- bucket S3 compatível remoto, aguardando autorização e configuração segura.

### Autorizar somente a leitura do Instagram

A integração usa **Instagram Login**, compatível com o adaptador em
`graph.instagram.com`. No [painel da Meta](https://developers.facebook.com/apps),
confirme que o app da COLLAB oferece **API setup with Instagram login**, selecione
a conta profissional `@lojacollablumiar` e habilite somente
`instagram_business_basic`. Se necessário, a titular aceita o convite de teste
nas permissões de sites do Instagram. O
[Unified Login](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/get-started#configuration)
usa outro host e a configuração padrão exige acesso a mensagens. Se o painel só
oferecer Unified Login, mantenha o feed desativado até confirmar um fluxo
compatível que conceda apenas leitura.

Para autorização por código, cadastre
`https://<host-HTTPS-controlado-pela-COLLAB>/api/instagram/callback` exatamente
como informado em `INSTAGRAM_REDIRECT_URI`. No teste real, use um endereço HTTPS
já autorizado e encaminhe somente esse caminho para `127.0.0.1:3113`. O servidor
temporário recebe apenas o callback. O host e o encaminhamento HTTPS ainda
precisam ser definidos.

Guarde `INSTAGRAM_APP_ID`, `INSTAGRAM_APP_SECRET` e `INSTAGRAM_REDIRECT_URI` em
um arquivo de configuração privado fora do Git e do OneDrive. Use o ID e o
segredo exibidos nas configurações de **Instagram Login**.

```powershell
node --env-file="<caminho-privado>" --conditions=react-server --import tsx scripts/instagram-auth.ts authorize
```

A titular abre a URL mostrada pelo comando, entra diretamente no Instagram e
autoriza a leitura da conta oficial. O código é trocado no servidor e o token
de longa duração vai para `%LOCALAPPDATA%\COLLAB\instagram\credentials.json`.
Restrinja o acesso a esse diretório à conta que executa o servidor. Copie o
caminho **absoluto** exibido para `INSTAGRAM_CREDENTIALS_FILE` no `local.env`
privado do ADMIN local. Inicie a aplicação com `npm run local:start` e abra a Home
local. Use `MERCADO_PAGO_CHECKOUT_ENABLED=false` no ambiente privado do teste. O
feed busca até seis publicações e mantém cache de dez minutos por processo.

O comando abaixo pode ser programado diariamente pelo operador. Ele renova
somente tokens válidos com pelo menos 24 horas e vencimento em até 14 dias.
Se o token for revogado ou expirar, a titular autoriza de novo. Se o teste usar
um token já emitido no painel, o adaptador também aceita `INSTAGRAM_USER_ID` e
`INSTAGRAM_ACCESS_TOKEN` no ambiente de execução normal do servidor. O runner
local isolado mantém esses dois valores externos desabilitados.

```powershell
node --conditions=react-server --import tsx scripts/instagram-auth.ts refresh
```

[Instagram Login e renovação](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/business-login)

### Pendente

- revisão das páginas institucionais preliminares e confirmação dos dados do
  fornecedor e dos canais, conforme o [checklist jurídico e comercial](docs/lancamento-legal.md);
- as versões preliminares de trocas e entregas já incluem os textos da COLLAB.
  Falta definir o e-mail de atendimento e a condição de troca por preferência.
  O endereço de retirada e o WhatsApp de entregas ficam fora do pacote demonstrativo;
- validação visual do upload local pela proprietária com um arquivo autorizado;
- bucket privado de produção e inventário autorizado de fotografias;
- primeiro administrador em ambiente remoto autorizado;
- domínio remetente, SPF/DKIM e envio transacional real;
- inventário autorizado de artistas, produtos e fotografias;
- ativação futura do fluxo público de pedidos, que permanece desabilitado;
- avaliações e histórico de compra real;
- pagamentos, webhooks, validação profissional de taxas e tributos;
- cotação e contratação real de frete;
- deploy público e operação em produção.

## Capturas demonstrativas

As imagens abaixo são capturas reais da interface pública em modo demonstrativo,
produzidas antes da integração do catálogo persistido. Elas preservam a
identidade visual atual, mas não representam dados reais, operação comercial ou
as telas administrativas mais recentes. Novas capturas do dashboard e do
financeiro dependem de revisão da proprietária antes de serem versionadas.

| Página inicial                                                                  | Catálogo                                                                                    |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| ![Página inicial da COLLAB LUMIAR](docs/portfolio/screenshots/home-desktop.png) | ![Catálogo demonstrativo da COLLAB LUMIAR](docs/portfolio/screenshots/catalogo-desktop.png) |

| Produto                                                                              | Artistas                                                               | Interface mobile                                                                 |
| ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| ![Detalhes de produto demonstrativo](docs/portfolio/screenshots/produto-desktop.png) | ![Página de artistas](docs/portfolio/screenshots/artistas-desktop.png) | ![Página inicial em viewport mobile](docs/portfolio/screenshots/home-mobile.png) |

## Tecnologias

| Área           | Tecnologias                                                       |
| -------------- | ----------------------------------------------------------------- |
| Frontend       | Next.js 16, React 19, TypeScript, Tailwind CSS 4                  |
| Servidor       | Server Components e módulos server-only do Next.js                |
| Dados          | PostgreSQL 18, Drizzle ORM, Postgres.js                           |
| Autenticação   | Better Auth 1.7, Resend, sessões e papéis CUSTOMER/ADMIN          |
| Testes         | Node.js Test Runner, TSX, PostgreSQL e S3 descartáveis em Docker  |
| Infraestrutura | Docker Desktop, Docker Compose e Railway                          |
| Qualidade      | Biome, TypeScript estrito, GitHub Actions e npm audit             |
| Segurança      | Gitleaks, pre-commit, variáveis privadas e controle de migrations |

## Arquitetura

```mermaid
flowchart TB
  browser["Navegador\n✅ Implementado"] --> next["Next.js App Router\n✅ Páginas e componentes"]
  next --> server["Camada server-side\n✅ Ambiente e serviços privados"]
  server --> instagram["Instagram API\n◐ Serviço preparado; autorização pendente"]
  server --> drizzle["Drizzle ORM e Postgres.js\n✅ Schema e conexão preparados"]
  drizzle --> postgres["PostgreSQL 18 local + Railway development\n✅ 0000–0002; 0003 somente local"]
  server --> auth["Better Auth + Resend\n◐ Auth aplicado; envio real pendente"]
  server --> finance["Precificação financeira\n✅ Motor, painel e auditoria administrativa"]
  server --> media["Mídia privada S3 + Sharp\n✅ Local ativo; validação visual pendente"]
  server -. futuro .-> payment["Mercado Pago\n○ Planejado"]
  server -. futuro .-> shipping["Melhor Envio\n○ Planejado"]
  tests["Testes locais + Docker\n✅ PostgreSQL 18 descartável"] --> server
  tests --> drizzle
```

Legenda: ✅ implementado · ◐ preparado/parcial · ○ planejado.

O navegador recebe apenas informações públicas. Credenciais e integrações
privadas ficam em módulos server-only. A Railway possui ambientes separados de
`development` e `production`; as migrations de catálogo, autenticação e
precificação financeira foram aplicadas em development, cada uma com backup,
preflight e autorização explícita.

## Banco de dados

O modelo foi desenhado para PostgreSQL com valores monetários em centavos,
estoque não negativo, unidades físicas padronizadas e auditoria temporal.

| Tabela                    | Responsabilidade                                    |
| ------------------------- | --------------------------------------------------- |
| `artists`                 | Perfil e estado dos artistas                        |
| `categories`              | Taxonomia hierárquica do catálogo                   |
| `products`                | Conteúdo, preço e publicação dos produtos           |
| `product_categories`      | Associação N:N entre produtos e categorias          |
| `product_variations`      | SKU, atributos, preço opcional e estoque            |
| `product_images`          | Imagens, texto alternativo e ordenação              |
| `shipping_profiles`       | Peso e dimensões de item e embalagem                |
| `customer_addresses`      | Contrato futuro de endereços para autenticação      |
| `financial_*`             | Políticas, encargos, custos, cenários e auditoria   |
| `media_*`                 | Ativos privados, variantes, estado e checksums      |
| `artist_images`           | Perfil/apresentação e texto alternativo             |
| `product_media_links`     | Vínculo da galeria ao ativo processado              |
| `fiscal_*`                | Configuração, documentos e eventos fiscais privados |
| `product_fiscal_profiles` | Classificação opcional pendente de validação        |
| `transactional_email_*`   | Fila idempotente e tentativas de e-mails comerciais |

A migration inicial inclui PKs, FKs, checks, índices, funções e triggers para
hierarquia de categorias, publicação consistente, estoque, imagens e logística.
Ela foi validada em PostgreSQL 18 descartável e aplicada exclusivamente na
Railway development. As migrations `0001_collab_auth` e
`0002_collab_financial_pricing` também foram aplicadas pelo runner controlado.
A `0002` passou antes por rotação preventiva da credencial, novo backup custom,
restauração comparada e ensaio em clone PostgreSQL 18 descartável. Veja
[a documentação de migrations](docs/database-migrations.md) e o [modelo
financeiro](docs/financial-model.md).

A `0003_collab_media_storage` é aditiva, passou por backup, restauração comparada
e ensaio controlado no clone local descartável. Em 25 de novembro de 2026, foi
aplicada uma única vez pelo runner protegido somente ao PostgreSQL local
persistente; o backup pós-migration também foi restaurado e comparado. A
migration permanece ausente dos bancos remotos. Consulte
[armazenamento de imagens](docs/media-storage.md).

A `0007_collab_fiscal` é aditiva e foi aplicada somente ao PostgreSQL local
persistente pelo procedimento controlado. Ela não autoriza emissão, cálculo de
tributos, certificado digital ou comunicação com autoridades fiscais.

A `0008_collab_transactional_notifications` foi aplicada exclusivamente ao
PostgreSQL local persistente pelo runner protegido, após backup restaurado e
ensaio em clone descartável. O envio comercial real continua desabilitado.
O processador usa `tsx` como dependência de produção, inclusive em instalações
com `npm ci --omit=dev`. Consulte
[e-mails transacionais](docs/transactional-notifications.md).

## Integrações

- **Instagram:** tipos, componente e serviço oficial server-only preparados;
  depende da autorização da organizadora da conta.
- **Better Auth + Resend:** autenticação, adaptador e templates de autenticação
  preservados; notificações comerciais usam uma camada server-only separada e
  uma outbox idempotente preparada. Cadastro público e envio real seguem
  desabilitados até domínio, credenciais e segurança serem validados.
- **Mercado Pago:** adaptador Checkout Pro, preferência, consulta e webhook
  autenticado preparados; a migration `0005` foi aplicada somente ao PostgreSQL
  local, enquanto o checkout público permanece desativado e nenhuma cobrança
  real é executada.
- **Melhor Envio:** cotação server-only preparada sobre os perfis logísticos;
  credenciais e contratação real permanecem desativadas.
- **TikTok Shop Brasil:** cliente server-only com assinatura da Open API,
  autorização, webhooks e catálogo com vínculo de anúncios e prévia por SKU.
  Em **Admin → Estoque → Estoque por canal**, o saldo físico, as reservas,
  as alocações exclusivas ou por quantidade e o histórico são consultados no
  PostgreSQL. O worker sincroniza alocações com `TIKTOK_SHOP_STOCK_SYNC_ENABLED=true`.
  Os pedidos recebidos por webhook entram em **Admin → Pedidos** com o canal
  TikTok Shop quando `TIKTOK_SHOP_ORDER_IMPORT_ENABLED=true`.
  O detalhe do pedido TikTok acompanha pós-venda, reembolsos confirmados e
  vistorias com `TIKTOK_SHOP_AFTER_SALES_ENABLED=true`.
  O checkout do site usa Mercado Pago e cota pelo Melhor Envio. O pedido
  TikTok usa pagamento do marketplace. O painel consulta pacotes, etiquetas
  oficiais e rastreio e registra despachos pela API TikTok Shop. A logística
  externa exige `TIKTOK_SHOP_LOGISTICS_ENABLED=true` e uma confirmação da
  modalidade da loja em `TIKTOK_SHOP_LOGISTICS_CONFIRMATION`. O bloqueio segue
  ativo até a confirmação da conta COLLAB.
  Em **Admin → Financeiro → Financeiro TikTok Shop**, a flag
  `TIKTOK_SHOP_FINANCE_ENABLED=true` permite importar extratos em reais e
  registrar a apuração manual por pedido, mediante aprovação fiscal.
  A reconciliação periódica usa `TIKTOK_SHOP_RECONCILIATION_ENABLED=true`
  e o worker `npm run notifications:process -- --tiktok-shop --watch`.
  Em **Admin → TikTok Shop**, acompanhe a conexão, gerencie anúncios e
  solicite reconciliação pela fila. Pedidos e financeiro têm filtros de canal,
  e **Estoque** mostra os saldos do site e do TikTok por SKU.
  Os avisos administrativos do TikTok reutilizam os e-mails da COLLAB.
  Com a migração `0021` aplicada e o Resend configurado, o worker
  `npm run notifications:process -- --tiktok-shop --watch --send` processa
  tanto os eventos do marketplace quanto a fila de envio. Assine
  `UPCOMING_AUTHORIZATION_EXPIRATION` no Partner Center para receber os
  avisos de vencimento da autorização.
  [Configuração e progresso](docs/progresso-tiktok-shop.md) ·
  [Plano de ativação na Railway](docs/progresso-tiktok-shop.md#plano-de-ativação-progressiva-na-railway).

## Organização principal

```text
src/
├── app/                    # rotas públicas do App Router
├── components/             # componentes públicos e administrativos
├── data/                   # catálogo demonstrativo
├── db/
│   ├── schema/             # schema Drizzle por domínio
│   └── validation/         # regras de domínio testáveis
├── lib/server/             # banco, autenticação, catálogo e integrações privadas
└── types/                  # contratos TypeScript
drizzle/                    # SQL versionado e manifesto SHA-256
scripts/                    # checks, planos e runners de migration
tests/                      # testes locais e integração PostgreSQL
docs/
├── database-migrations.md  # estratégia segura de migrations
├── authentication.md       # Better Auth e e-mail transacional
├── admin-dashboard.md      # rotas, segurança e limites do painel
├── financial-model.md      # regras, arredondamentos e limites financeiros
├── local-admin-preview.md  # guia iniciante do painel administrativo local
├── public-catalog-integration.md # contratos públicos do catálogo
├── performance-audit.md    # medições e limites da auditoria local
├── media-storage.md        # upload, processamento, S3 e publicação segura
├── local-database-reconciliation.md # recuperação segura local
└── portfolio/              # materiais de GitHub e LinkedIn
```

## Qualidade e segurança

- TypeScript estrito e lint/format com Biome;
- testes locais de domínio, schema, manifesto e proteções de ambiente;
- suíte real em PostgreSQL 18 descartável, com rollback e concorrência;
- migration transacional com advisory lock, checksum e proteção contra
  reaplicação;
- `.env.local`, chaves, dumps, evidências e relatórios sensíveis ignorados;
- Gitleaks no hook pre-commit e em GitHub Actions com histórico completo;
- dependências auditadas com `npm audit`;
- nenhum workflow executa deploy ou altera infraestrutura.

Consulte [SECURITY.md](SECURITY.md) para reporte responsável e resposta a
possíveis vazamentos.

## Execução local

### Requisitos

- Node.js 20.19 ou superior;
- npm;
- Docker Desktop para PostgreSQL/S3 locais e suítes descartáveis de integração.

```powershell
npm ci
npm run local:setup
npm run local:start
```

O fluxo cria a configuração privada fora do Git, inicia PostgreSQL e S3 local
identificados somente em loopback e abre o Next.js em `127.0.0.1`. A aplicação deve ser
acessada exatamente em `http://localhost:3000`. O primeiro `ADMIN` local é
provisionado separadamente e apenas uma vez; consulte o guia antes de executar
qualquer comando administrativo.

`local:start` supervisiona uma única instância, valida a identidade HTTP e do
banco antes do pré-aquecimento e recusa conflitos sem encerrar processos
desconhecidos. `local:stop` encerra graciosamente essa instância e o Compose da
COLLAB, preservando dados e sessões. Build e typecheck usam saídas isoladas do
`.next` de desenvolvimento. Consulte o
[guia da pré-visualização local](docs/local-admin-preview.md) para diagnóstico e
recuperação controlada.

### Variáveis de ambiente

`.env.example` contém somente o contrato vazio. Valores reais devem permanecer
em `.env.local` durante o desenvolvimento ou no gerenciador seguro da plataforma
de hospedagem.

No painel ADMIN, **Segurança** abre `/admin/seguranca` para alterar a senha da
conta autenticada. Consulte [as regras e os testes](docs/authentication.md).

Banco, Better Auth, e-mail, Mercado Pago, Melhor Envio e Instagram são
exclusivamente server-side. Nenhuma credencial de autenticação utiliza o prefixo
`NEXT_PUBLIC_`.

`CATALOG_DATA_SOURCE` aceita `demo`, `persisted-local` ou `persisted-railway`.
`local:start` usa `persisted-local` e valida o banco em `127.0.0.1:55432`.
O modo Railway usa o `DATABASE_URL` privado em runtime e exige o marcador e o
manifesto do PostgreSQL aprovado. Consulte o
[registro da TTS 21.1](docs/progresso-tiktok-shop.md#tts-211--catálogo-persistido-na-railway).

### Scripts

| Comando                                       | Finalidade                                                                                                                                           |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run dev`                                 | inicia só o Next.js; exige ambiente configurado                                                                                                      |
| `npm run lint`                                | valida estilo e problemas estáticos                                                                                                                  |
| `npm run typecheck`                           | verifica tipos em saída isolada do servidor                                                                                                          |
| `npm test`                                    | executa os testes locais                                                                                                                             |
| `npm run build`                               | produz build isolado do `.next` de desenvolvimento                                                                                                   |
| `npm run test:integration:db`                 | cria PostgreSQL 18 descartável e testa migrations                                                                                                    |
| `npm run test:integration:media`              | testa S3 descartável e persistência após restart                                                                                                     |
| `npm run db:check`                            | executa somente `SELECT 1` pelo túnel development                                                                                                    |
| `npm run db:migrations:check`                 | confere manifesto e checksums sem conectar                                                                                                           |
| `npm run db:migrations:plan`                  | simula offline o plano da migration                                                                                                                  |
| `npm run db:migrate:homologacao -- --dry-run` | confere o PostgreSQL privado, o ledger e as pendências de homologação                                                                                |
| `npm run local:setup`                         | prepara PostgreSQL 18 persistente e migrations                                                                                                       |
| `npm run local:admin:create`                  | provisiona uma única conta ADMIN local                                                                                                               |
| `npm run homologacao:admin:create -- --apply` | cria a primeira conta ADMIN no banco de homologação vazio. [Procedimento de operador](docs/homologacao-railway.md#sequência-operacional-autorizável) |
| `npm run local:start`                         | inicia ou reconhece a única instância gerenciada                                                                                                     |
| `npm run local:stop`                          | encerra site e banco local; preserva os volumes                                                                                                      |
| `npm run local:status`                        | identifica site, processo, porta e Compose                                                                                                           |
| `npm run local:recover`                       | arquiva controles obsoletos somente quando seguro                                                                                                    |
| `npm run local:verify`                        | audita banco, ledger e ADMIN somente em leitura                                                                                                      |

Os comandos de aplicação de migration possuem proteções adicionais e não fazem
parte da rotina normal de desenvolvimento.

A integração PostgreSQL exercita o ciclo comercial com clientes e provedores
simulados. Para incluir o navegador, use o mesmo `COLLAB_NEXT_DIST_DIR` de um
build isolado em modo `demo` e informe o executável local do Edge ou Chromium
em `COLLAB_E2E_BROWSER` antes de executar `npm run test:integration:db`.

> A divergência local da `0002` foi recuperada em um volume novo. O volume
> original permanece preservado e não deve receber edição de ledger. Consulte o
> [registro da reconciliação local](docs/local-database-reconciliation.md).

### Vitrine demonstrativa isolada (Etapa 2.16.4)

Com Node.js 24 e as dependências do repositório instaladas pelo lockfile:

```powershell
npm run build:showcase
npm run test:showcase
npm run start:showcase
```

Abra <http://127.0.0.1:3016>. Confira o aviso de demonstração, a busca e os
filtros do catálogo, os produtos, os artistas, as categorias e as políticas.
Na Home e em Artistas, toda a área de cada card de artista abre seu perfil.
Adicione uma peça aos favoritos e ao carrinho, altere a quantidade e recarregue
a página para conferir a persistência no navegador. Preços e estoque vêm das
fixtures. A vitrine tem chaves de armazenamento próprias e exibe `noindex`.

O build reúne apenas as rotas e os componentes públicos previstos em
`.collab-showcase/`, com fontes de dados demonstrativas. Ele não usa `.env.local`
nem precisa de PostgreSQL, S3 ou credenciais, e o único endpoint da aplicação
revalida o carrinho e os favoritos sem persistência no servidor. O teste abre
um servidor temporário em loopback. A vitrine usa o runtime do Next.js para
busca e validação do carrinho. O build imprime a pasta isolada de publicação
`.collab-showcase/release-*`. O roteiro para enviar essa pasta está no
[guia de publicação manual da vitrine](docs/publicacao-vitrine.md).

**Antes da publicação:** aprovar o host, a janela e o custo, definir HTTPS e
o acesso dos revisores, publicar manualmente apenas a vitrine isolada e
repetir os testes de navegação e das rotas ausentes. O painel e as integrações
continuam no aplicativo completo, cuja homologação segue o plano separado
em [Homologação da COLLAB](docs/homologacao-railway.md).

## Roadmap

- [x] Identidade visual e páginas públicas responsivas
- [x] Catálogo e artistas demonstrativos
- [x] Schema PostgreSQL, migration versionada e testes Docker
- [x] Preparação segura da API oficial do Instagram
- [x] Persistência, gestão local e integração segura do catálogo à vitrine
- [x] Painel administrativo local protegido e CRUD do catálogo
- [x] Motor e painel local de precificação com auditoria financeira
- [x] Pré-visualização administrativa persistente e isolada da Railway
- [x] Aplicar a migration financeira controlada em development
- [ ] Validar profissionalmente taxas e tributos antes da operação comercial
- [x] Armazenamento privado local e processamento seguro de imagens
- [x] Aplicar `0003` com backup e validar o S3Mock privado local
- [ ] Configurar bucket privado remoto somente após autorização específica
- [ ] Primeiro ADMIN remoto autorizado
- [x] Fundação local da autenticação de clientes com Better Auth
- [x] Migration de autenticação aplicada no development
- [ ] Domínio Resend validado e e-mail testado no development
- [x] Carrinho e favoritos locais com revalidação pública
- [x] Pedidos e checkout preparados localmente, com ativação pública pendente
- [x] Mercado Pago e webhooks autenticados preparados, sem cobranças habilitadas
- [ ] Melhor Envio e fluxo logístico
- [ ] Autorização do Instagram e deploy público

## Créditos e processo de desenvolvimento

O trabalho inclui levantamento técnico, arquitetura, implementação frontend e
backend, modelagem PostgreSQL, segurança, automação de testes, documentação e
preparação de infraestrutura. Codex e outras ferramentas de IA são utilizadas
como apoio à implementação, revisão e validação; as decisões de produto,
arquitetura e aceite permanecem sob responsabilidade humana.

Materiais adicionais para apresentação estão em
[docs/portfolio](docs/portfolio/README.md).

## Direitos de uso

Este repositório não possui licença open source permissiva. A disponibilização
do código para fins de portfólio não concede autorização para reutilizar a marca
**COLLAB LUMIAR**, o logotipo, a identidade visual, fotografias, textos de
artistas ou demais ativos comerciais.

O uso público atual foi autorizado para fins de portfólio. Novas fotografias,
textos de artistas e itens do inventário deverão passar por uma nova revisão de
direitos antes de serem incluídos ou usados comercialmente.

As mídias reais mais recentes ficam no ambiente local até a revisão de direitos.
O repositório usa a capa já autorizada quando o vídeo local não está disponível.
Para exibir o contato público de entrega, configure `DELIVERY_PICKUP_ADDRESS` e
`DELIVERY_WHATSAPP_NUMBER` no ambiente privado.

### Exportação de catálogo para a Meta

Em **ADMIN → Produtos → Exportar para Meta**, revise o resumo e baixe o CSV
para importar manualmente no Commerce Manager. O download usa a origem
comercial HTTPS já configurada em `BETTER_AUTH_URL` e o catálogo persistido
na Railway. Cada variação tem um ID estável, preço em BRL e disponibilidade
pelo saldo livre para o site. O campo `product_type` leva a categoria da
COLLAB, e `condition` usa `new` para o catálogo de peças vendidas como novas.

Use a mesma fonte de dados para atualizar itens já importados. Revise
manualmente no Commerce Manager os anúncios que deixaram de ser elegíveis.
[Especificação CSV da Meta](https://developers.facebook.com/documentation/ads-commerce/catalog/reference)
