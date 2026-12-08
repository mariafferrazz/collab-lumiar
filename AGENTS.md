<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# COLLAB: regras permanentes do projeto

## Escopo, idioma e arquitetura

- Mantenha todo o código da loja dentro deste diretório `collab/`; não altere
  projetos irmãos em `gabi/`.
- Use Next.js App Router, TypeScript estrito, Tailwind CSS, PostgreSQL,
  Drizzle ORM e Better Auth, com versões estáveis e documentação oficial atual.
  Use Docker com PostgreSQL descartável para migrations e testes de integração.
- A interface e o conteúdo são em pt-BR, os valores em BRL e o fuso comercial é
  `America/Sao_Paulo`. Priorize celular, acessibilidade, SEO, desempenho,
  manutenção simples e segurança de operação comercial.
- Trabalhe somente na etapa solicitada. Preserve funcionalidades, contratos de
  API e esquema de banco; mudanças de esquema exigem migração versionada e
  compatível. Não refatore fora do escopo sem justificativa.
- Antes de editar, leia `AGENTS.md`, `README.md`, `package.json`, a estrutura do
  projeto e as migrações existentes. Apresente plano curto e arquivos previstos.
- Prefira alterações pequenas e verificáveis. Evite `any`, dependências
  desnecessárias, código morto e segredos no código.

## Segurança e integrações

- Somente `.env.example`, com valores vazios, pode ser versionado. Nunca adicione
  `.env`, `.env.local`, arquivos por ambiente, credenciais, chaves, certificados
  privados, dumps ou backups ao Git.
- Trate toda variável `NEXT_PUBLIC_` como pública e incorporável ao bundle. Use
  esse prefixo somente para valores realmente públicos e revisados. Toda
  credencial privada deve ter nome sem esse prefixo e permanecer no servidor.
- Módulos que acessam segredos devem importar `server-only` e usar o helper em
  `src/lib/server/env.ts`. Eles não podem ser importados por componentes client.
- Nunca exponha segredos via `next.config.ts`, props serializadas, respostas de
  API, mensagens de erro, telemetria ou logs. Nunca copie valores sensíveis para
  relatórios, issues, pull requests ou documentação.
- Valide entradas no servidor, trate erros, autorize por recurso, limite
  requisições em endpoints sensíveis e não registre dados pessoais sensíveis.
- Nunca envie ao navegador service-role key, tokens privados de redes sociais,
  chaves privadas de pagamento ou de frete. Documente configurações em
  `.env.example` e nunca versione `.env` real.
- Não armazene número de cartão, CVV ou credenciais bancárias. Use checkout
  hospedado ou tokenização do provedor.
- Nunca confie em preço, total ou frete enviados pelo navegador: recalcule no
  servidor. Confirme pagamentos por webhook autenticado e consulta ao provedor,
  sempre com idempotência.
- Para serviços ainda sem credenciais, implemente adaptadores explícitos e mocks
  somente em desenvolvimento, com aviso visível de simulação. Nunca registre
  pagamento simulado como transação real.
- Não altere produção nem execute operações destrutivas sem autorização expressa.
- No Better Auth, mantenha segredo, sessões, tokens e adaptadores exclusivamente
  no servidor. Cadastro público recebe apenas o papel `CUSTOMER`; `ADMIN` exige
  provisionamento separado e autorização explícita. Verifique sessão e permissão
  no servidor, próximo ao recurso, e nunca confie apenas no Proxy ou na interface.
- O ambiente de pré-visualização administrativa deve aceitar somente o banco
  marcado `COLLAB_LOCAL_DEVELOPMENT_DATABASE` em `127.0.0.1:55432`, PostgreSQL
  principal 18. Nunca reutilize o runner local para Railway, remova seus guards
  ou adicione uma rota web para criar `ADMIN`.
- Mantenha o cadastro público desabilitado por padrão. Ele só pode ser liberado
  depois que o provedor de e-mail, o domínio remetente, SPF/DKIM, os links HTTPS e
  os fluxos de segurança forem validados no ambiente autorizado.
- Credenciais de e-mail transacional são server-only. Nunca registre chaves,
  destinatários, tokens ou links completos de verificação/recuperação; respostas
  públicas de reenvio e recuperação devem permanecer neutras para evitar
  enumeração de contas.
- No Mercado Pago, mantenha Access Token e Webhook Secret no servidor, valide a
  assinatura e consulte o pagamento no provedor. Processe webhooks com
  idempotência e nunca confie apenas no retorno visual do checkout.
- No Melhor Envio, mantenha OAuth e tokens no servidor, proteja endereços, valide
  CEP/encomendas, trate renovação e separe ambientes de teste e produção.
- O token do Instagram é privado, deve ter escopo mínimo e permanecer no servidor.
- O catálogo público persistido deve usar somente DTOs públicos e fonte
  explicitamente selecionada. Nunca exponha custos, participações, regras de
  encargos ou auditoria, nunca misture fixtures com registros persistidos e nunca
  use fallback demonstrativo silencioso diante de falha do banco.
- Armazenamento de mídia deve permanecer privado e server-only. Nunca envie
  credenciais S3 ao navegador, aceite chaves de objeto fornecidas pelo cliente
  ou exponha rascunhos por URL pública. Valide extensão, MIME, magic bytes,
  decodificação, tamanho e dimensões; remova metadados antes de publicar.
- Uploads exigem autorização `ADMIN`, origem confiável, limites explícitos,
  idempotência e associação ao recurso. A entrega pública deve revalidar produto
  publicado ou artista ativo; falhas parciais devem ficar auditáveis e nunca
  transformar um objeto incompleto em mídia pública.
- Não aplique `0003_collab_media_storage` automaticamente no banco local ou
  remoto. Exija backup, preflight e autorização específicos; preserve o volume
  PostgreSQL reconciliado e o volume de mídia em qualquer rotina normal.
- O runner de mídia deve manter alvos distintos para ensaio descartável e banco
  persistente. Nunca reutilize a autorização `REHEARSE_COLLAB_LOCAL_MEDIA` para
  aplicação real, pule a evidência restaurada ou amplie o manifesto aceito além
  de `0000–0003` sem uma nova revisão e migration.
- Não aplique `0004_collab_orders` automaticamente. Use somente o runner
  `local-orders`, separado do runner de mídia, após backup restaurado, ensaio
  descartável e autorização específica vinculada ao checksum da `0004`.
- Não aplique `0005_collab_mercado_pago` automaticamente. Use somente o runner
  `local-payments`, separado dos runners anteriores, após backup restaurado,
  ensaio descartável e autorização específica vinculada ao checksum da `0005`.
- Não aplique `0006_collab_financial_operations` automaticamente. Use somente o
  runner `local-financial-operations`, separado dos runners anteriores, após
  backup restaurado, ensaio descartável e autorização específica vinculada ao
  checksum da `0006`.
- Não aplique `0007_collab_fiscal` automaticamente. Ela permanece somente
  preparada até existir backup restaurado, ensaio descartável, runner separado
  e autorização específica. Nunca use dados fiscais reais em testes ou ative
  emissão sem fornecedor e validação contábil.
- Não aplique `0008_collab_transactional_notifications` automaticamente. Exija
  backup, restauração, ensaio descartável, runner separado e autorização
  específica; aceite do provedor não equivale a entrega e resposta ambígua
  exige reconciliação, nunca repetição cega.
- `persisted-local` aceita exclusivamente o PostgreSQL local identificado em
  `127.0.0.1:55432`. Prévia de rascunho exige `ADMIN`, execução por requisição,
  `noindex` e ausência de cache público ou mutações.
- Antes de commit ou publicação, execute a detecção de segredos no trabalho atual
  e no histórico. Se houver vazamento, revogue e rotacione; não reescreva o
  histórico nem faça force push automaticamente.
- Workflows devem usar permissões mínimas e nunca executar deploy ou publicação
  sem uma etapa futura explicitamente autorizada.

## Regra financeira central

- Existe uma única conta recebedora. O cliente paga 100% à conta comercial; o
  gateway nunca divide a cobrança entre proprietária, organizadora e artistas.
- A regra vigente da COLLAB usa o preço-base acrescido de 60% para a
  mercadoria, com frete cotado e cobrado à parte. Do preço final da
  mercadoria, destine 60% ao artista, 20% à desenvolvedora e 20% à
  organizadora, antes dos encargos.
- Preserve os 60% do artista. Taxas, retenções, tributos e outros encargos
  comprovados atinentes à venda reduzem somente os 40% das gestoras, em
  partes iguais. Use o líquido efetivamente liquidado e deduza apenas
  encargos adicionais fora do extrato, uma vez por encargo. Registre
  o centavo indivisível como resíduo auditável.
- Mantenha pendente a apuração tributária sem evidência. Encaminhe margem
  insuficiente, divergência ou reembolso à conciliação manual. Preserve os
  snapshots e repasses legados e a versão financeira de cada pedido.
- Aplique a regra atual às novas precificações do site e do TikTok. No site,
  valide um cenário `collab-pricing-v3` para novos pedidos. Conclua pedidos
  antigos pela versão registrada na venda. Revise as apurações TikTok
  anteriores pela regra atual, preservando o histórico.
- Previsão não equivale a venda, recebimento, saldo disponível ou repasse.
  Antes de automatizar valores definitivos, exija configuração e validação
  humana das regras comerciais, tributárias e de fechamento.

## Integração multicanal com o TikTok Shop

- Integre o TikTok Shop ao e-commerce existente. Preserve as funcionalidades
  atuais e evolua a arquitetura em uso, com PostgreSQL na Railway, dashboard
  administrativo, serviços, filas persistentes e notificações.
- Mantenha o Mercado Pago responsável pelos pagamentos do site e o Melhor Envio
  pela logística do site. Use os provedores autorizados pelo TikTok Shop para
  os pagamentos e a logística dos pedidos desse canal.
- Centralize catálogo, SKUs, estoque, pedidos e financeiro no PostgreSQL.
  Reutilize tabelas, serviços e componentes existentes sempre que atendam ao
  fluxo multicanal. Preserve a regra financeira central da COLLAB.
- Garanta idempotência em eventos, comandos e tentativas repetidas. Preserve a
  atomicidade nas operações de estoque, pedidos e financeiro e aplique os
  controles de segurança do projeto.
- Use exclusivamente os contratos oficiais das APIs. Confirme os endpoints,
  as versões e as permissões na documentação oficial aplicável ao canal.
  Nunca invente endpoints ou permissões.
- Não execute alterações em produção. Mantenha credenciais no servidor e fora
  do Git, dos logs e das respostas públicas.

### Uso de recursos e acompanhamento

- Inspecione somente os arquivos relevantes à etapa. Aproveite auditorias já
  realizadas e releia arquivos apenas quando necessário.
- Evite refatorações fora do escopo, documentação redundante e instalação de
  dependências desnecessárias.
- Execute testes direcionados às alterações de cada etapa. Reserve as suítes
  completas para marcos de integração.
- Trabalhe somente na etapa solicitada. Aguarde orientação antes de avançar.
- Mantenha um único arquivo de progresso conciso para a integração, com as
  decisões, as etapas concluídas e as pendências.
- Entregue respostas objetivas com as alterações, os testes, as pendências e
  a próxima etapa.

## Qualidade e entrega

- Crie migrações versionadas e testes para caminhos críticos quando essas áreas
  entrarem no escopo.
- Rode lint, typecheck, build e testes disponíveis. Explique qualquer verificação
  que não puder ser executada.
- Em cada etapa, entregue resumo, arquivos alterados, variáveis de ambiente,
  comandos de instalação e teste, resultados, limitações e passos exatos de
  validação manual.
- Documente decisões no `README.md` e confirme os critérios de aceitação antes de
  avançar para outra etapa.
