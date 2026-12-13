<p align="center">
  <img src="public/brand/collab-logo.png" alt="COLLAB LUMIAR" width="520" />
</p>

# COLLAB LUMIAR

A COLLAB é uma loja colaborativa de artesanato e produtos autorais de Lumiar,
Nova Friburgo e região. A vitrine apresenta as peças, técnicas e histórias
dos artistas. O painel administrativo reúne catálogo, mídias, estoque,
precificação e operações comerciais por canal.

**Site oficial** · [www.collablumiar.com.br](https://www.collablumiar.com.br)

**Estado em 11 de dezembro de 2026.** A vitrine pública e o ADMIN protegido
estão em produção na Railway. O catálogo usa PostgreSQL e armazenamento
privado de mídia. Elisa Quadros e Adriana Cezar · Botánē têm perfis públicos.
A Home e o catálogo exibem Gente de Madeira e os três produtos Botánē.
Os produtos são apresentados com **Preço a definir** e consulta pela
página de atendimento. Checkout, cadastro público e integrações comerciais
seguem desabilitados. [Checklist operacional](docs/homologacao-railway.md)

- [Estado por ambiente](#estado-por-ambiente)
- [Stack e arquitetura](#stack-e-arquitetura)
- [Banco, autenticação e mídias](#banco-autenticação-e-mídias)
- [Catálogo e operação comercial](#catálogo-e-operação-comercial)
- [Integrações e SEO](#integrações-e-seo)
- [Execução local e manutenção](#execução-local-e-manutenção)
- [Segurança, qualidade e release](#segurança-qualidade-e-release)
- [Roadmap](#roadmap)

## Estado por ambiente

| Ambiente               | Estado confirmado                                                                                                                                                                                                                                                            |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Produção               | Site no domínio oficial, ADMIN protegido, PostgreSQL 18 privado e bucket de mídia exclusivo. A Web ativa usa o release `9ab1fe879727e621089f048e69f71ff4982684c6` e o ledger contém 25 migrações, de `0000` a `0024`.                                                        |
| Homologação            | Web, PostgreSQL e bucket separados. Armazenamento e cotação do Melhor Envio Sandbox validados no runtime. O teste de frete na interface aguarda catálogo elegível e acesso privado que preserve a checagem de origem. O worker segue sem deploy e o migrator está desligado. |
| Development na Railway | PostgreSQL separado para desenvolvimento e verificações autorizadas.                                                                                                                                                                                                         |
| Local persistido       | Site completo e ADMIN local com PostgreSQL e S3 compatível em Docker. Conta, catálogo, imagens e sessões pertencem ao ambiente local.                                                                                                                                        |
| Demo isolada           | Vitrine com fixtures para apresentação, com build próprio e política `noindex`.                                                                                                                                                                                              |

### Evolução do projeto

1. A interface responsiva e os dados demonstrativos deram base à vitrine
   pública, com páginas de artistas e produtos e navegação por categoria.
2. PostgreSQL, Better Auth e o ADMIN local passaram a persistir catálogo,
   mídia e regras financeiras. O fluxo comercial incorporou reservas
   transacionais, pedidos, pagamentos, frete e notificações.
3. A arquitetura multicanal reutilizou estoque, filas e gestão administrativa
   para o TikTok Shop. O modo `persisted-railway` passou a validar a
   identidade e o ledger de um banco privado compartilhado pela aplicação.
4. A homologação comprovou a Web e o S3 na Railway e a cotação no Melhor Envio
   Sandbox. Produção recebeu banco, bucket e ADMIN próprios. O lote inicial
   foi importado preservando vínculos e rascunhos, e a vitrine abriu no
   domínio oficial.
5. As Etapas 10.43 a 10.45 prepararam a atualização e validaram a
   restauração do backup. Na Etapa 10.46, a migração
   `0023_collab_storefront_publication` levou o ledger de produção a
   24 entradas. A vitrine foi publicada pelo SHA aprovado e o acesso
   público foi restabelecido após as verificações.
   [Checklist da atualização](docs/homologacao-railway.md#etapa-1046--migração-e-deploy-da-nova-vitrine)

## Stack e arquitetura

| Área          | Stack                                                                                               |
| ------------- | --------------------------------------------------------------------------------------------------- |
| Aplicação Web | Next.js 16 com App Router, React 19, TypeScript estrito e Tailwind CSS 4                            |
| Runtime       | Node.js 24, Server Components, Route Handlers e módulos `server-only`                               |
| Dados         | PostgreSQL 18, Drizzle ORM e Postgres.js                                                            |
| Identidade    | Better Auth com sessões e papéis `CUSTOMER` e `ADMIN`                                               |
| Mídia         | S3 compatível via AWS SDK, Sharp e rotas autorizadas de entrega                                     |
| Operação      | Railway para Web e serviços operacionais, Docker Compose para ambiente local e isolamento de testes |
| Qualidade     | Biome, Node.js Test Runner, TSX, GitHub Actions, Gitleaks e Dependabot                              |

```mermaid
flowchart TB
  visitor["Visitantes e clientes"]
  operator["Operação ADMIN"]
  providers["Mercado Pago e TikTok Shop"]
  social["Instagram API"]

  subgraph web["Web Next.js na Railway ou em localhost"]
    public["Vitrine e conta do cliente<br/>Home, catálogo, artistas e categorias"]
    seo["Metadata, sitemap, robots e JSON-LD<br/>Em produção"]
    admin["Dashboard ADMIN<br/>Catálogo, estoque, pedidos e financeiro"]
    auth["Better Auth<br/>Sessões, papéis e autorização"]
    commerce["Serviços server-only<br/>Catálogo, preços, reservas, frete e checkout"]
    media["Mídia<br/>Upload autorizado, Sharp e entrega por rota"]
    ingress["APIs e webhooks<br/>Validação, assinatura e idempotência"]
    export["CSV Meta por SKU<br/>Em produção"]
  end

  db[("PostgreSQL privado por ambiente<br/>Catálogo, sessões, estoque, pedidos e ledger")]
  queue[("Fila e outbox no PostgreSQL")]
  s3[("Bucket S3 privado por ambiente")]
  worker["Worker de filas e conciliação<br/>Sem deploy ativo"]
  mp["Mercado Pago Checkout Pro"]
  me["Melhor Envio<br/>Cotação Sandbox validada em homologação"]
  tiktok["TikTok Shop<br/>Catálogo, pedidos, logística e extratos"]
  notify["Resend e WhatsApp Business<br/>Notificações sob habilitação"]
  meta["Meta Commerce Manager<br/>Importação manual"]

  visitor --> public
  operator --> admin
  public --> seo
  public --> commerce
  public --> media
  admin --> auth
  public --> auth
  admin --> commerce
  admin --> media
  admin --> export
  providers -. eventos comerciais .-> ingress
  public -. feed de leitura .-> social
  commerce --> db
  auth --> db
  media --> db
  media --> s3
  ingress --> db
  ingress --> queue
  commerce --> queue
  queue -. processamento .-> worker
  worker -. conciliação .-> db
  worker -. sincronização .-> tiktok
  worker -. envio autorizado .-> notify
  commerce -. checkout habilitado .-> mp
  commerce -. cotação habilitada .-> me
  db --> export
  export -. importação manual .-> meta
```

As linhas tracejadas representam integrações condicionadas à configuração
e à habilitação de cada ambiente. Web, ADMIN e worker compartilham o
PostgreSQL do próprio ambiente. O ADMIN gerencia o catálogo central.
Adaptadores externos ficam atrás dos serviços e das guardas de cada canal.

### Estrutura do repositório

| Caminho                                                                               | Responsabilidade                                                                                        |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `src/app/`, `src/proxy.ts`                                                            | Páginas públicas, conta, ADMIN, Route Handlers, webhooks, mídia e controles de acesso e indexação       |
| `src/components/`                                                                     | Layout, componentes públicos e administrativos, carrinho, formulários e SEO                             |
| `src/data/`, `public/`                                                                | Conteúdo institucional, fixtures e ativos públicos versionados                                          |
| `src/db/schema/`, `src/db/validation/`                                                | Schema Drizzle por domínio, relações e validações                                                       |
| `src/lib/catalog/`, `src/lib/admin/`, `src/lib/seo/`                                  | Consultas e elegibilidade do catálogo, gestão administrativa e política de indexação                    |
| `src/lib/commerce/`, `src/lib/orders/`, `src/lib/financial/`, `src/lib/fiscal/`       | Carrinho, reservas, pedidos, precificação, conciliação e controles fiscais                              |
| `src/lib/server/`                                                                     | PostgreSQL, autenticação, processamento e storage de mídia, integrações privadas e serviços TikTok Shop |
| `src/lib/payments/`, `src/lib/shipping/`, `src/lib/queues/`, `src/lib/notifications/` | Contratos de vendas, logística, filas e notificações                                                    |
| `src/types/`                                                                          | Tipos e contratos TypeScript usados pelas interfaces                                                    |
| `drizzle/`                                                                            | SQL incremental e manifesto de migrações                                                                |
| `scripts/`, `tests/`                                                                  | Runners de manutenção, migração, worker, testes de domínio e integração isolada                         |
| `docs/`, `.github/workflows/`                                                         | Roteiros operacionais, decisões, materiais de portfólio e verificações de entrega                       |

## Banco, autenticação e mídias

- **PostgreSQL.** Catálogo, categorias, SKUs, perfis de embalagem, estoque,
  pedidos e snapshots financeiros ficam no banco. Chaves, constraints e
  transações preservam relações, saldo e histórico.
- **Migrações.** O manifesto em `drizzle/manifest.json` registra os checksums.
  O executor verifica ordem e identidade e usa transação, advisory lock e
  ledger persistente. O app lê o ledger. DDL e a gravação do histórico
  pertencem ao executor autorizado. A Web em produção exige 25 entradas
  no ledger, incluindo a migração aditiva `0024_collab_artist_logo`, aplicada
  na Etapa 10.50. [Guia de migrações](docs/database-migrations.md)
- **Identidade e ADMIN.** Better Auth valida sessão e papéis no servidor.
  Cada ambiente tem suas próprias contas e sessões. O provisionador
  autorizado cria o primeiro ADMIN do ambiente. O painel administra
  artistas, categorias, produtos, variantes, estoque, mídias e logística,
  com módulos de pedidos, financeiro e fiscal. [Autenticação](docs/authentication.md)
  · [Painel](docs/admin-dashboard.md)
- **Mídias.** O upload passa por validação de conteúdo e processamento
  Sharp. O banco guarda estado, checksums, metadados, variantes e vínculos.
  O S3 guarda originais e variantes de uso privado. Rotas da aplicação
  autorizam o acesso por ativo. A mídia pública depende da publicação
  e os rascunhos usam acesso administrativo. [Armazenamento](docs/media-storage.md)

**Edição no ADMIN.** As páginas usam títulos compactos com ações identificadas
por texto e ícones. Avisos de publicação e segurança ficam perto das ações.
Em **Produtos → produto → Imagens**, selecione ou arraste
fotos e acompanhe o progresso de cada arquivo. A biblioteca indica capa,
mídia privada e vínculos com variações, com atualização após a confirmação do
servidor. A capa vem primeiro e as demais fotos mantêm a sequência. A foto de
uma variação pode continuar na galeria geral. A Home alterna todas as fotos
públicas de cada produto, incluindo as de variações, sem duplicação. Em **Variações**, cada card mostra foto, SKU, preço, estoque e
status, com edição e seleção de mídia por miniatura. Os formulários sinalizam
alterações pendentes, pedem confirmação antes de sair pelos links do painel e
mantêm os valores digitados se a validação falhar. Depois de criar, o formulário
fica pronto para outro cadastro. Na edição, os campos refletem os dados salvos
do registro aberto.

**Cadastro de artistas.** O ADMIN separa nome do artista, marca, biografia e os
perfis do Instagram. Os dados antigos são recuperados nos campos correspondentes
sem migração. Artistas sem marca cadastrada mantêm seu perfil na vitrine.

**Mídias de artista.** Em **ADMIN → Artistas → artista → Imagens do artista**,
preencha o texto alternativo e use **Selecionar fotografia** ou **Selecionar logo**.
Os dois controles também aceitam arrastar e soltar. Use **Substituir logo**
para enviar outra ou **Remover logo** para desvinculá-la. A Home e a página
Artistas usam as mídias persistidas na transição ao passar o mouse. Só artistas
ativos têm mídias acessíveis ao público. Sem uma foto ou logo cadastrada para
Elisa Quadros, a vitrine usa o respectivo original. O vídeo e o pôster originais
passam pela mesma proteção de artista ativo.

`persisted-railway` confere a identidade e a compatibilidade do banco em
runtime Node.js. O build funciona sem conexão com PostgreSQL. Uma
falha de acesso ao catálogo persistido interrompe a consulta e mantém
o modo de dados configurado.

## Catálogo e operação comercial

### Vitrine pública e elegibilidade comercial

**Regra ativa em produção desde a Etapa 10.46.** A publicação depende do conteúdo,
da categoria e da imagem principal pronta. Uma peça pode entrar na Home,
no catálogo, na categoria e no perfil da artista antes de ter preço, SKU,
estoque ou embalagem. A vitrine exibe **Preço a definir** quando o preço
aguarda validação e oferece consulta pelo canal comercial existente.
O ADMIN pode completar os dados comerciais depois.

Carrinho, reserva, cotação de frete e checkout verificam no servidor
o SKU ativo, a precificação aprovada, o estoque disponível e a embalagem.
A exportação Meta exclui rascunhos, dados demonstrativos e SKUs com
dados comerciais incompletos. Um SKU elegível com saldo zero pode constar
no CSV como indisponível.

### Home, perfis e opções de produto

A Home carrega todos os artistas ativos e produtos publicados no catálogo
persistido. Os carrosséis têm rolagem automática, ordem sorteada a cada
visita, controles por teclado e toque e respeito à preferência por movimento
reduzido. Os cartões de artistas alternam entre a foto e a logo persistidas,
com os originais protegidos de Elisa preservados.

A ordem padrão da Home e do catálogo geral distribui os produtos por rodadas
de artistas, alternando a categoria mostrada no card quando possível. A
sequência do catálogo acompanha os links de paginação e o formulário de
filtros durante a visita. As ordenações por novidade, nome e preço continuam
disponíveis no seletor.

Em produção desde a Etapa 10.52, um único temporizador de três segundos
coordena as galerias gerais da Home. Cada card prepara a próxima foto e
mantém a atual se a seguinte estiver carregando. O mouse pausa somente
o card sob o cursor, que retoma no próximo ciclo. Uma foto fica estática.

Descrições e biografias extensas continuam no HTML e podem ser expandidas.
O perfil enquadra a fotografia inteira e mantém o vídeo em área contínua.

Em **ADMIN → Artistas → artista → Vídeo de apresentação**, envie, visualize,
substitua ou remova um MP4 de até 40 MB e dois minutos. O vídeo usa o S3 privado
do ambiente e a reprodução por faixas. O FFmpeg preserva os fluxos compatíveis
com a Web e prepara os demais em H.264/AAC. O runtime Railway instala FFmpeg
pelo Railpack. Para testar uploads localmente, disponibilize ffmpeg e ffprobe
no PATH do processo. A rotina de backup existente inclui os vídeos com os
demais objetos do bucket. O vídeo original de Elisa permanece como padrão
quando ela está sem um vídeo enviado pelo ADMIN.
A página do produto usa a foto vinculada à opção escolhida, quando
disponível, e recupera a galeria geral ao voltar à opção padrão dos inaladores.
Produtos persistidos com uma foto pública usam o mesmo enquadramento
da galeria, com a imagem inteira e sem controles de troca.

A vitrine Botánē mostra nove fotos do Inalador, duas do Roll On e uma
da Sinergia. Os 23 originais e as 14 variações foram preservados. A foto
coletiva do Roll On voltou à galeria com uma nota que distingue os
frascos ilustrados da unidade de 10 mL. O Inalador e a Sinergia usam
a descrição do cadastro local. O Roll On mantém os atributos e as oito
composições informadas pela marca, com exceções nos trechos que descrevem
tratamento. Os 11 arquivos privados têm pendências específicas.
[Resultado em produção](docs/homologacao-railway.md#publicação-da-foto-coletiva-do-roll-on)

A promoção de vitrine reaproveita `catalog:transfer`. A prévia mostra as
diferenças para os IDs escolhidos. O comando de publicação exige o
SHA-256 dessa prévia e reaproveita os objetos privados pelo checksum.
[Procedimento de promoção do catálogo](docs/homologacao-railway.md#etapa-1058--promoção-incremental-do-catálogo)

A transferência incremental usa o catálogo existente e conserva os
identificadores das imagens vinculadas às variações. A autorização de
publicação é separada da importação em rascunho e da elegibilidade comercial.

### Revisão do catálogo no ADMIN

Produtos simples usam um único SKU de venda, com estoque, preço, imagens e
logística gerenciados nos detalhes do produto. Na vitrine, o produto simples
usa a galeria geral. Produtos com variações têm uma opção disponível para
aparecer primeiro. A troca de modo preserva os SKUs e seus vínculos.

Em **ADMIN → Produtos → detalhes do produto**, a **Biblioteca de imagens**
lista as fotos prontas do produto, inclusive as desvinculadas. Em rascunho,
use **Vincular à galeria** ou marque as fotografias e clique em **Vincular
selecionadas**. As alterações aparecem na hora. Use **Definir capa**, **Subir**
e **Descer** para ajustar a galeria. O seletor **Foto da variação**
fica no formulário de cada variação. Desvincular uma foto conserva o
arquivo privado e os identificadores.

Quando houver referência local, **Ver referência completa** abre uma
prévia privada com todas as fotos e os dados de referência. **Editar com
dados da referência** preenche título, descrição e atributos para revisão.
**Carregar opções da referência** preenche as opções das variações.
Salvar o produto prepara um rascunho. A administração revisa os alertas,
confere a prévia do cadastro e decide quando acionar **Publicar**.

### Precificação e estoque multicanal

A regra `collab-pricing-v3` vale para novas precificações do site e do
TikTok Shop. Uma base de R$ 100 gera R$ 160 para a mercadoria, com frete
calculado à parte. Antes dos encargos, a artista recebe R$ 96 e cada
gestora recebe R$ 32. Taxas e tributos reduzem as parcelas das gestoras
em partes iguais e a parcela da artista é preservada. A conciliação usa
valores efetivamente liquidados e desconta cada encargo uma vez. Margem
negativa bloqueia o fechamento. Pedidos antigos preservam seus snapshots e
sua versão financeira. A cobrança do site usa uma conta recebedora.
[Modelo financeiro](docs/financial-model.md)

O saldo físico, as reservas e as movimentações ficam centralizados no
PostgreSQL. Alocações controlam a quantidade disponível por canal e
permitem reservar peças únicas para um canal exclusivo. O fluxo de
pedidos usa transações, idempotência e verificação de disponibilidade
para evitar reservas duplicadas e saldo negativo.

### Exportação para a Meta

O exportador está no **ADMIN → Produtos → Exportar para Meta** desde a
Etapa 10.46. O formato para importação manual no Commerce Manager usa uma
linha e um ID estável por SKU, preço em BRL, saldo livre para o site e URLs
HTTPS do produto e das imagens autorizadas. A configuração da Meta prevê
um único catálogo para Instagram Shopping e WhatsApp Business.

A vitrine atual tem zero SKUs elegíveis para exportação. A conferência de
produção também identificou uma pendência de leitura do saldo ao consultar
o exportador. A homologação do CSV e a vinculação dos ativos Meta seguem
pendentes.
[Especificação do feed da Meta](https://developers.facebook.com/documentation/ads-commerce/catalog/reference)

## Integrações e SEO

| Integração         | Implementação e estado operacional                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Instagram          | Leitura server-only via Instagram Login, feed com fallback editorial e utilitário de autorização e renovação. A ativação depende de outorga da conta profissional e da validação do callback HTTPS. [Utilitário de autorização](scripts/instagram-auth.ts)                                                                                                                                                                  |
| WhatsApp Business  | Adaptador de notificações ADMIN de pagamento confirmado usa a outbox e deduplicação por entrega. Envio desabilitado. Homologação depende de conta, template e destinatários autorizados. O canal de consulta da vitrine e o catálogo Meta são fluxos distintos dos avisos automáticos.                                                                                                                                      |
| TikTok Shop Brasil | Cliente assinado, autorização, webhooks, catálogo, estoque, pedidos, pós-venda, logística, financeiro e reconciliação implementados. As oito flags estão desabilitadas por padrão. A homologação da conta, permissões, logística e extratos começa por autorização e leitura na Development Shop BR. O marketplace processa seus pagamentos e autoriza sua logística. [Progresso e ativação](docs/progresso-tiktok-shop.md) |
| Mercado Pago       | Checkout Pro por preferência, confirmação via webhook autenticado, consulta e idempotência. Fluxo exercitado com simulações e separado dos pedidos TikTok. Homologação oficial do checkout e webhook de teste pendente. Cobranças públicas desabilitadas.                                                                                                                                                                   |
| Melhor Envio       | Cotação server-only com os perfis de embalagem. OAuth e cotação Sandbox validados no servidor de homologação. Teste na interface adiado até haver catálogo elegível e acesso privado compatível com a checagem de origem. Renovação segura dos tokens e credenciais de produção exclusivas são requisitos de ativação.                                                                                                      |
| Resend             | Adaptador e templates transacionais disponíveis. Notificações comerciais passam por outbox com retentativas e idempotência. Envio comercial requer homologação, domínio remetente e configuração aprovada. [Notificações](docs/transactional-notifications.md)                                                                                                                                                              |

**SEO.** A vitrine em produção tem sitemap dinâmico de páginas públicas,
artistas, categorias e produtos publicados, inclusive peças somente em
vitrine. A origem canônica, Open Graph e JSON-LD usam dados do catálogo
e conteúdo local de Lumiar e Nova Friburgo. `robots.txt` é configurado
por ambiente e as páginas privadas e os ambientes fora de produção recebem
`noindex`. O [sitemap.xml](https://www.collablumiar.com.br/sitemap.xml)
e o [robots.txt](https://www.collablumiar.com.br/robots.txt) responderam
HTTP 200 no domínio oficial. O Google Search Console está verificado e
a indexação da Home já foi solicitada. O envio do sitemap segue pendente.

## Execução local e manutenção

Instale Node.js 24 com npm e abra o Docker Desktop. Na pasta do projeto,
instale as dependências pelo lockfile e prepare o ambiente persistido.

```powershell
npm ci --include=dev
npm run local:setup
```

O setup verifica PostgreSQL 18 e S3 local, preserva a configuração privada
existente e usa o conjunto permitido pelo runner local. Em uma instalação
nova que ainda precise de migrações adicionais, siga o roteiro específico
de evolução do schema. O manifesto canônico inclui migrações cuja
aplicação é uma operação separada do setup local.
[Guia local](docs/local-admin-preview.md) · [Migrações locais](docs/database-migrations.md)

Se for uma instalação nova e o banco local estiver vazio, execute
`npm run local:admin:create` uma vez e informe os dados diretamente no
prompt protegido. Se a conta já existir, inicie o site e entre com ela.

```powershell
npm run local:start
```

Abra [localhost:3000](http://localhost:3000) ou
[localhost:3000/admin](http://localhost:3000/admin). Use `localhost` como
origem do navegador, inclusive para login. `local:start` supervisiona
uma instância e valida separadamente a identidade HTTP e do banco. Em
caso de conflito de porta, use o diagnóstico antes de intervir.

| Comando                                                                       | Uso                                                                       |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `npm run local:status`                                                        | Conferir instância, porta e serviços Docker locais                        |
| `npm run local:verify`                                                        | Verificar banco, ledger e ADMIN local em leitura                          |
| `npm run local:media:check`                                                   | Verificar armazenamento local de mídia                                    |
| `npm run local:stop`                                                          | Encerrar a instância gerenciada preservando os volumes                    |
| `npm run local:recover`                                                       | Recuperar controles obsoletos quando o diagnóstico confirmar que é seguro |
| `npm run db:migrations:plan -- --ledger-state=absent`                         | Conferir o manifesto e simular o plano offline para um ledger ausente     |
| `npm run lint` · `npm run typecheck` · `npm run build`                        | Validar a compilação e a qualidade estática                               |
| `npm test` · `npm run test:integration:db` · `npm run test:integration:media` | Testar domínio e integrações com PostgreSQL e S3 descartáveis             |

`.env.example` lista o contrato de configuração. Mantenha os valores
privados na configuração local protegida ou no gerenciador de segredos
do ambiente correspondente. `CATALOG_DATA_SOURCE` distingue `demo`,
`persisted-local` e `persisted-railway`.

### Vitrine demonstrativa separada

```powershell
npm run build:showcase
npm run test:showcase
npm run start:showcase
```

Abra [127.0.0.1:3016](http://127.0.0.1:3016). A demonstração usa dados
fictícios, armazenamento do navegador próprio e saída isolada. O build
da demo funciona sem PostgreSQL, S3 ou configuração privada.
[Guia de publicação da demo](docs/publicacao-vitrine.md)

## Segurança, qualidade e release

- Validação e autorização no servidor, sessões e papéis por ambiente,
  credenciais exclusivas e acesso ao banco pela rede privada. Prévia
  local, armazenamento e contas permanecem isolados da Railway.
- As rotas sensíveis verificam sessão, papel e propriedade ou origem
  conforme a operação. Webhooks validam assinatura e registram eventos de
  forma idempotente. Filas persistentes permitem retentativas e
  conciliação.
- Testes direcionados cobrem domínio, mídia privada, checkout, concorrência
  em estoque e migrações. As suítes de integração rodam em serviços
  descartáveis e usam fixtures e provedores simulados nos fluxos comerciais.
- O CI executa lint, typecheck e build. Secret Scan e o hook do Gitleaks
  verificam segredos. O deploy é manual por SHA validado, em janela
  autorizada. No PR de consolidação, o Dependency Review aguarda a
  habilitação do Dependency Graph.
  [Diagnóstico](docs/homologacao-railway.md#etapa-1047--revisão-no-github)
- Antes de SQL em produção, a operação gera backup custom protegido,
  confere SHA-256, restaura em PostgreSQL descartável e faz dry-run
  com identidade e ledger conferidos. Evidências e credenciais ficam
  fora do repositório. Na Etapa 10.50, a cópia restaurada validou a aplicação
  exclusiva da `0024` e a preservação das 24 entradas anteriores.
  [Política de segurança](SECURITY.md) · [Checklist Railway](docs/homologacao-railway.md)

```mermaid
flowchart LR
  commit["Branch isolada<br/>SHA aprovado"] --> checks["CI e Secret Scan"]
  checks --> preflight["Backup restaurado<br/>Dry-run e identidade conferida"]
  preflight --> window["Janela autorizada<br/>Escritas suspensas"]
  window --> schema["Migração incremental<br/>Ledger compatível"]
  schema --> release["Deploy manual da Web<br/>Arquivo do SHA"]
  release --> smoke["HTTPS, catálogo, ADMIN<br/>e mídia validados"]
  smoke --> reopen["Reabertura do ambiente"]
```

Após a transação da 0024, use uma Web compatível com o ledger de 25 entradas.
Para voltar ao par anterior, valide o backup em destino separado, preserve o
banco atual e o S3 e reconcilie as escritas posteriores ao backup antes de
trocar a conexão.

A produção tem backup diário às 03h de Brasília no bucket privado Standard
`collab-production-backup`, com criptografia Restic, deduplicação de mídias
e retenção de 30 dias. O primeiro snapshot foi restaurado em PostgreSQL 18
isolado, com 25 migrações e 209 objetos de mídia verificados. As cópias
extras antes de operações críticas usam o mesmo repositório. O alerta de
falha ou ausência roda pelo Codex às 04h30, quando o computador da operação
está conectado.
[Backups e recuperação de produção](docs/backups-producao.md)

## Roadmap

### Concluído

- Vitrine pública, domínio HTTPS, autenticação ADMIN e catálogo persistido
  em produção.
- Banco, bucket privado, upload e processamento de mídia por ambiente.
- Checkout e pedidos exercitados em ambiente isolado, com estoque
  transacional e regras financeiras por versão.
- Cotação do Melhor Envio Sandbox validada pelo servidor de homologação.
- Publicação de peças só para vitrine, exportador Meta no ADMIN e SEO
  dinâmico em produção. A migração 0023 completou o ledger de 24 entradas.
- Logo opcional de artistas, Home dinâmica e descrições expansíveis em produção.
  A migração 0024 completou o ledger de 25 entradas.
- Search Console verificado e pedido de indexação da Home enviado.

### Implementado e aguardando homologação

- TikTok Shop implementado com ativação progressiva pendente.
- Mercado Pago de teste, leitura do Instagram e notificações por
  WhatsApp Business e Resend aguardam as respectivas validações externas.

### Pendente

- Confirmar rótulos e composições da Botánē antes de incorporar as imagens
  e as informações mantidas fora da vitrine pública.
- Enviar o sitemap validado ao Google Search Console.
- Concluir o Dependency Review e a revisão humana do
  [PR #7](https://github.com/mariafferrazz/collab-lumiar/pull/7).
  O merge para `main` depende de autorização.
- Homologar a cotação pela interface, a renovação segura do OAuth do
  Melhor Envio e os fluxos externos de pagamento, logística e pós-venda.
- Homologar a importação do CSV Meta e vincular o catálogo único aos canais
  quando a conta estiver habilitada.
- Concluir a revisão fiscal, comercial e das políticas antes de abrir
  checkout e cadastro público.
  [Checklist jurídico e comercial](docs/lancamento-legal.md)

## Capturas demonstrativas

Capturas de portfólio da vitrine com dados demonstrativos, produzidas
antes da integração do catálogo persistido.

| Página inicial                                                                  | Catálogo                                                                                    |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| ![Página inicial da COLLAB LUMIAR](docs/portfolio/screenshots/home-desktop.png) | ![Catálogo demonstrativo da COLLAB LUMIAR](docs/portfolio/screenshots/catalogo-desktop.png) |

| Produto                                                                              | Artistas                                                               | Interface mobile                                                                 |
| ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| ![Detalhes de produto demonstrativo](docs/portfolio/screenshots/produto-desktop.png) | ![Página de artistas](docs/portfolio/screenshots/artistas-desktop.png) | ![Página inicial em viewport mobile](docs/portfolio/screenshots/home-mobile.png) |

## Créditos e direitos de uso

O trabalho inclui levantamento técnico, arquitetura, implementação frontend
e backend, modelagem PostgreSQL, segurança, automação de testes, documentação
e preparação de infraestrutura. Codex e outras ferramentas de IA apoiam a
implementação, a revisão e a validação. As decisões de produto, arquitetura
e aceite permanecem sob responsabilidade humana.
[Materiais de portfólio](docs/portfolio/README.md)

Este repositório é disponibilizado para fins de portfólio com direitos
reservados. A disponibilização do código não concede autorização
para reutilizar a marca **COLLAB LUMIAR**, seu logotipo, a identidade
visual, fotografias, textos de artistas ou demais ativos comerciais.
Novas fotografias, textos e itens do inventário dependem de revisão de
direitos antes de inclusão ou uso comercial.
