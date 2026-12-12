# Homologação e operação da COLLAB na Railway

## Estado operacional

O [site oficial](https://www.collablumiar.com.br) está em produção na
Railway com o ledger de 25 migrações. O histórico das versões e
deployments está no checklist operacional abaixo.
A vitrine exibe os quatro produtos publicados com **Preço a definir** e a
Home alterna as fotos por um temporizador compartilhado. Checkout, cadastro
público e integrações comerciais seguem desabilitados.
[Validação da vitrine pública](#etapas-1052-a-1055--vitrine-pública-e-sincronização)

Os inventários e roteiros abaixo registram o estado de cada etapa no
momento da execução. Os resultados mais recentes estão no checklist
operacional.

## Arquitetura e evidências

| Ambiente operacional | Finalidade                                                              |
| -------------------- | ----------------------------------------------------------------------- |
| `development`        | Desenvolvimento e testes técnicos, com recursos e credenciais próprios. |
| `homologacao`        | Staging definitivo para validação funcional e de integrações.           |
| `production`         | Operação comercial real, isolada.                                       |

O ambiente legado `staging` (`b4805e2a-a53c-4968-9e96-6490671f2f00`) foi
excluído na Etapa 10.25. O inventário foi revalidado no projeto
`0609ea19-1bcd-418e-8491-1864d27d11a7` antes da única operação de exclusão.
O staging tinha zero serviços, bancos, volumes, buckets, domínios, variáveis
compartilhadas e alterações pendentes. Não foram encontradas referências
ativas nas configurações dos outros ambientes, nos workflows ou nas automações
inspecionadas. O procedimento da vitrine temporária permanece como
[registro histórico](publicacao-vitrine.md).

| Ambiente      | ID                                     | Antes (serviços, volumes, buckets) | Depois  |
| ------------- | -------------------------------------- | ---------------------------------- | ------- |
| `development` | `051966cd-8f03-44cf-a0ee-2645e6db76ab` | 1, 1, 0                            | 1, 1, 0 |
| `homologacao` | `73671de3-f464-4470-b377-7a99fe161ccd` | 4, 1, 1                            | 4, 1, 1 |
| `production`  | `7438b82c-ea33-49a2-8086-28651e15065d` | 1, 1, 0                            | 1, 1, 0 |
| `staging`     | `b4805e2a-a53c-4968-9e96-6490671f2f00` | 0, 0, 0                            | Ausente |

A CLI Railway 5.74.1 retornou o ID autorizado ao excluir o ambiente.
A conferência posterior retornou somente os três ambientes operacionais. IDs
e inventários dos serviços, deployments, volumes, buckets e variáveis
compartilhadas dos ambientes mantidos coincidiram com o inventário anterior.
O `collab-migrator` foi preservado. [Operação oficial](https://docs.railway.com/cli/environment)

| Recurso existente | Identidade e uso                                                                                                                      |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Projeto COLLAB    | `0609ea19-1bcd-418e-8491-1864d27d11a7`.                                                                                               |
| Homologação       | `73671de3-f464-4470-b377-7a99fe161ccd`.                                                                                               |
| `Postgres-wbHa`   | PostgreSQL 18.7, host privado `postgres-wbha.railway.internal:5432`, banco `railway`, marcador `COLLAB_RAILWAY_HOMOLOGACAO_73671DE3`. |
| `collab-web`      | Next.js em `https://collab-web-homologacao.up.railway.app`, sem deploy confirmado nesta etapa.                                        |
| `collab-worker`   | Fila de avisos e processamento TikTok, sem deploy confirmado nesta etapa.                                                             |
| `collab-migrator` | Serviço temporário. O contêiner atual usa o SHA anterior ao novo provisionador.                                                       |
| `collab-media`    | Bucket privado existente. Use o nome S3 efetivo da variável `BUCKET`, que pode incluir sufixo.                                        |

Conforme evidência fornecida, as 23 migrações `0000–0022` estão registradas,
com zero pendências, 63 tabelas, 2 views, 2 sequências e estrutura de estoque.
Checksum do conjunto `0d4de1aeb79b42edc2a32e8f199812a038591d145bf18973166845d23bcd7b97`.
Fingerprint `270620d3ddc815866739e6f50542625f1732d0fc194b9378fdcbcf878bf519e4`,
medido com `collab_migrator_homologacao`. Backup custom, restauração comparada,
ensaio e cópia externa verificada por SHA-256 já foram concluídos. Preserve
suas evidências fora do Git. Não reaplique migrações nem modifique os SQL.
Segundo a consulta SQL informada, a tabela de usuários da homologação está
vazia. O provisionador confere essa condição novamente sob lock, na execução.
Em caso de discrepância durante o preflight futuro, interrompa e use o
[procedimento de operador](database-migrations.md#homologação--estado-confirmado).

O modo `sslmode=require` garante criptografia. A validação do certificado
exige `verify-full` com a autoridade certificadora compatível.

O papel collab_app_homologacao lê o ledger e opera tabelas e sequências do
negócio. DDL e gravação do ledger pertencem ao papel de migração. Web, Worker e
ADMIN usam o papel da aplicação, com o mesmo banco e TLS. A conferência do
fingerprint via `pg_control_system()` continua restrita ao operador de migrations.

## Web e Worker

Use Node.js 24 e `package-lock.json`. Em Railpack, fixe
`RAILPACK_NODE_VERSION=24` e `RAILPACK_NODE_NPM_INSTALL="npm ci --include=dev"`.
O `tsx` é dependência de runtime do projeto. Preserve `scripts/`, `src/` e
`drizzle/` no artefato, além da saída do Next. Configure `COLLAB_NEXT_DIST_DIR=.next-performance-build`
no build e no start. A Railway fornece `PORT`. O build usa as variáveis de
configuração, mas não precisa alcançar o PostgreSQL. Forneça as mesmas variáveis
de destino no runtime e preserve a guarda de banco privado. O catálogo usa
`persisted-railway` e propaga erro de banco. Um catálogo vazio pode ser legítimo.
[Node.js no Railpack](https://railpack.com/languages/node/)

| Operação                          | Comando ou configuração                                                                                                  |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Dependências                      | `npm ci --include=dev` para build, Worker e scripts de operador.                                                         |
| Build Web                         | `npm run build`                                                                                                          |
| Start Web                         | `npm run start -- --hostname 0.0.0.0`                                                                                    |
| Liveness                          | `GET /politica-de-privacidade` com HTTP 200. Autorize a sondagem separadamente das restrições na borda.                  |
| Worker pontual, após autorização  | `npm run notifications:process -- --tiktok-shop`                                                                         |
| Worker contínuo, após autorização | `npm run notifications:process -- --tiktok-shop --watch`, uma réplica inicialmente.                                      |
| Envio administrativo autorizado   | `npm run notifications:process -- --send --watch`, ou acrescente `--send` ao Worker TikTok se ele for o único remetente. |

Com todas as flags desligadas, a Web tem o necessário para iniciar sem
credenciais comerciais. O Worker encerra com sucesso antes de abrir uma conexão
quando nenhuma tarefa é elegível. Mantenha a configuração do serviço e deixe a
execução contínua para a ativação de uma fila autorizada. O loop usa o cliente
PostgreSQL existente, tenta novamente após 60 s em falha de ciclo e reage a
SIGTERM/SIGINT, terminando o ciclo em curso e fechando o pool. Use o tempo de
encerramento da Railway compatível com os limites das tarefas. As filas
persistentes usam reivindicação concorrente em PostgreSQL, idempotência,
retomada de trabalhos e backoff por tarefa. Nunca habilite `--send` em dois
serviços durante a homologação. [Fila existente](transactional-notifications.md)

Build e start não executam migrações, provisionamento ou envios. O healthcheck
só mede liveness. Valide HTTPS, banco com identidade correta, painel e bucket
separadamente. `/api/local-health` é exclusivo da prévia em loopback. Mantenha
autodeploy desabilitado e controle o acesso ao host de homologação na borda.
Preserve os cookies `Secure`, `HttpOnly` e `SameSite=Lax` e os cabeçalhos
encaminhados pela borda. [Healthchecks da Railway](https://docs.railway.com/deployments/healthchecks)

Na leitura da Etapa 10.25, o `collab-web` tinha o domínio canônico, sem deploy
nem fonte GitHub vinculada. As 20 comparações de configuração da Web passaram,
incluindo as oito flags TikTok em `false`, os modos de teste e a origem HTTPS.
A URL do banco correspondeu ao papel, host privado e parâmetro TLS esperados.
Mercado Pago, Melhor Envio e TikTok não tinham os tokens ou segredo consultados.
A configuração consultada não mostrava comandos explícitos de build/start nem
healthcheck. Confira e aplique os valores da tabela somente na janela autorizada.

## Variáveis por serviço e por fase

`Inicial` significa primeiro deploy da Web. `Fase` significa que o valor será
fornecido somente na operação autorizada. Nenhuma credencial real pertence
ao release, ao navegador, ao histórico da CLI ou ao relatório.

| Variável                                                                                                                                                                                                                                                            | Serviço                                               | Obrigatória                                   | Finalidade                                            | Estado esperado                                                                                                                                                      |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- | --------------------------------------------- | ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PORT`, `NODE_ENV`, `COLLAB_NEXT_DIST_DIR`                                                                                                                                                                                                                          | Web                                                   | Inicial                                       | Porta, runtime e artefato                             | Porta Railway, `production`, `.next-performance-build`.                                                                                                              |
| `RAILPACK_NODE_VERSION`, `RAILPACK_NODE_NPM_INSTALL`                                                                                                                                                                                                                | Web e Worker                                          | Quando usar Railpack                          | Runtime e instalação reproduzível                     | `24` e `npm ci --include=dev`.                                                                                                                                       |
| `RAILWAY_PROJECT_ID`, `RAILWAY_ENVIRONMENT_ID`, `RAILWAY_ENVIRONMENT_NAME`                                                                                                                                                                                          | Web, Worker e operadores                              | Automática                                    | Identidade Railway                                    | IDs deste ambiente, nome `homologacao`.                                                                                                                              |
| `CATALOG_DATA_SOURCE`, `COLLAB_RAILWAY_DATABASE_MARKER`                                                                                                                                                                                                             | Web e Worker, com marcador também no ADMIN e migrator | Inicial para Web e na fase do Worker          | Fonte e identidade do catálogo                        | `persisted-railway` e marcador acima.                                                                                                                                |
| `DATABASE_URL`                                                                                                                                                                                                                                                      | Web, Worker e ADMIN                                   | Inicial para Web e na fase do Worker ou ADMIN | PostgreSQL da aplicação                               | Referência privada do ambiente, papel `collab_app_homologacao`, `sslmode=require` ou `verify-full` com CA compatível.                                                |
| `DATABASE_ENVIRONMENT`                                                                                                                                                                                                                                              | Web/Worker                                            | Opcional                                      | Rótulo                                                | Pode permanecer ausente. Use somente rótulo do ambiente se necessário.                                                                                               |
| `BETTER_AUTH_URL`, `BETTER_AUTH_SECRET`                                                                                                                                                                                                                             | Web e ADMIN, com URL também no Worker de avisos       | Inicial para Web e na fase dos operadores     | Origem, sessões e links                               | Origem canônica acima, segredo exclusivo existente de pelo menos 32 caracteres.                                                                                      |
| `AUTH_PUBLIC_SIGNUP_ENABLED`, `AUTH_EMAIL_PROVIDER`                                                                                                                                                                                                                 | Web                                                   | Inicial                                       | Cadastro e entrega de e-mail                          | `false` e `disabled`.                                                                                                                                                |
| `AUTH_EMAIL_FROM`, `RESEND_API_KEY`                                                                                                                                                                                                                                 | Web e/ou Worker                                       | Fase autorizada                               | Remetente verificado e transporte                     | Ausentes no primeiro deploy.                                                                                                                                         |
| `COLLAB_HOMOLOGATION_ADMIN_APPROVED_EMAIL`                                                                                                                                                                                                                          | Operador ADMIN                                        | Fase ADMIN                                    | Vincula a criação à identidade autorizada             | E-mail aprovado disponível só na sessão privada.                                                                                                                     |
| `MIGRATION_TARGET`, `COLLAB_HOMOLOGATION_DATABASE_URL`                                                                                                                                                                                                              | Migrator                                              | Outra janela de migração                      | Guarda e papel de manutenção                          | `railway-homologation` e URL do papel de migração. Fora da Web e do Worker.                                                                                          |
| `COLLAB_HOMOLOGATION_DB_FINGERPRINT`, `COLLAB_HOMOLOGATION_BACKUP_EVIDENCE_PATH`, `COLLAB_HOMOLOGATION_MIGRATION_APPROVAL`                                                                                                                                          | Migrator                                              | Em aplicação futura                           | Confirmação vinculada ao alvo, evidência e pendências | Use somente em janela autorizada. Nenhuma aplicação pendente.                                                                                                        |
| `MEDIA_STORAGE_MODE`, `MEDIA_S3_ENDPOINT`, `MEDIA_S3_REGION`, `MEDIA_S3_BUCKET`                                                                                                                                                                                     | Web                                                   | Na validação S3, antes de liberar upload      | Modo remoto e destino do SDK                          | Use `railway-s3`, origem HTTPS, região do provedor e o `BUCKET` efetivo.                                                                                             |
| `MEDIA_S3_ACCESS_KEY_ID`, `MEDIA_S3_SECRET_ACCESS_KEY`, `MEDIA_S3_FORCE_PATH_STYLE`                                                                                                                                                                                 | Web                                                   | Na validação S3, antes de liberar upload      | Chaves e tipo de endereço                             | Referências do bucket da homologação. Use `false` para virtual-host, `true` somente se o bucket indicar path-style.                                                  |
| `MERCADO_PAGO_CHECKOUT_ENABLED`, `MERCADO_PAGO_ENVIRONMENT`                                                                                                                                                                                                         | Web                                                   | Inicial                                       | Trava de checkout e modo                              | `false` e `test`.                                                                                                                                                    |
| `MERCADO_PAGO_RETURN_BASE_URL`, `MERCADO_PAGO_COLLECTOR_ID`, `MERCADO_PAGO_ACCESS_TOKEN`, `MERCADO_PAGO_WEBHOOK_SECRET`                                                                                                                                             | Web                                                   | Fase MP                                       | Origem, vendedor, preferências e assinatura           | Ausentes inicialmente. Use app e vendedor de teste, origem igual a `BETTER_AUTH_URL`.                                                                                |
| `MELHOR_ENVIO_ENVIRONMENT`                                                                                                                                                                                                                                          | Web                                                   | Inicial                                       | Alvo de cotação                                       | `sandbox`.                                                                                                                                                           |
| `MELHOR_ENVIO_ORIGIN_POSTAL_CODE`, `MELHOR_ENVIO_APP_NAME`, `MELHOR_ENVIO_TECHNICAL_EMAIL`, `MELHOR_ENVIO_REDIRECT_URI`, `MELHOR_ENVIO_CLIENT_ID`, `MELHOR_ENVIO_CLIENT_SECRET`, `MELHOR_ENVIO_ACCESS_TOKEN`, `MELHOR_ENVIO_REFRESH_TOKEN`                          | Web                                                   | Fase Melhor Envio                             | Origem de frete e OAuth sandbox                       | Ausentes inicialmente. Use app exclusivo, escopo `shipping-calculate`. Use os campos OAuth conforme o fluxo. A renovação automática sem persistência está bloqueada. |
| `TIKTOK_SHOP_ENVIRONMENT`                                                                                                                                                                                                                                           | Web e Worker                                          | Inicial                                       | Alvo marketplace                                      | `sandbox`.                                                                                                                                                           |
| `TIKTOK_SHOP_ENABLED`, `TIKTOK_SHOP_PUBLISH_ENABLED`, `TIKTOK_SHOP_STOCK_SYNC_ENABLED`, `TIKTOK_SHOP_ORDER_IMPORT_ENABLED`, `TIKTOK_SHOP_AFTER_SALES_ENABLED`, `TIKTOK_SHOP_FINANCE_ENABLED`, `TIKTOK_SHOP_RECONCILIATION_ENABLED`, `TIKTOK_SHOP_LOGISTICS_ENABLED` | Web e Worker                                          | Inicial                                       | Autorização, escrita, sincronização e processamento   | Todos `false`.                                                                                                                                                       |
| `TIKTOK_SHOP_APP_KEY`, `TIKTOK_SHOP_APP_SECRET`, `TIKTOK_SHOP_SERVICE_ID`, `TIKTOK_SHOP_SHOP_ID`, `TIKTOK_SHOP_REDIRECT_URI`, `TIKTOK_SHOP_CREDENTIALS_KEY`                                                                                                         | Web e Worker                                          | Fase TikTok                                   | Autorização e credenciais cifradas                    | Ausentes inicialmente. App oficial, Development Shop BR, callback HTTPS exato e chave independente.                                                                  |
| `TIKTOK_SHOP_LOGISTICS_CONFIRMATION`, `TIKTOK_SHOP_MELHOR_ENVIO_AUTHORIZATION`                                                                                                                                                                                      | Web e Worker                                          | Fase logística                                | Evidência da modalidade e autorização específica      | Vazias até confirmação oficial.                                                                                                                                      |
| `INSTAGRAM_USER_ID`, `INSTAGRAM_ACCESS_TOKEN`                                                                                                                                                                                                                       | Web                                                   | Fase Instagram                                | Leitura do perfil e mídia                             | Ausentes inicialmente. A Web mantém fallback editorial quando a integração está indisponível.                                                                        |
| `INSTAGRAM_APP_ID`, `INSTAGRAM_APP_SECRET`, `INSTAGRAM_REDIRECT_URI`, `INSTAGRAM_CREDENTIALS_FILE`                                                                                                                                                                  | Operador de autorização Instagram                     | Fase Instagram                                | Fluxo offline e gravação privada                      | Ausentes inicialmente. Arquivo privado do operador, fora do Git.                                                                                                     |
| `ADMIN_NOTIFICATIONS_ENABLED`, `ADMIN_WHATSAPP_ENABLED`                                                                                                                                                                                                             | Worker                                                | Inicial                                       | Travas de envio                                       | `false`.                                                                                                                                                             |
| `ADMIN_NOTIFICATIONS_FROM`, `ADMIN_NOTIFICATIONS_REPLY_TO`, `ADMIN_NOTIFICATIONS_RECIPIENT_1`, `ADMIN_NOTIFICATIONS_RECIPIENT_2`                                                                                                                                    | Worker                                                | Fase de avisos                                | Remetente e destinatários permitidos                  | Ausentes inicialmente. `REPLY_TO` é opcional.                                                                                                                        |
| `ADMIN_WHATSAPP_ACCESS_TOKEN`, `ADMIN_WHATSAPP_PHONE_NUMBER_ID`, `ADMIN_WHATSAPP_API_VERSION`, `ADMIN_WHATSAPP_TEMPLATE_NAME`, `ADMIN_WHATSAPP_TEMPLATE_LANGUAGE`, `ADMIN_WHATSAPP_RECIPIENT_1`, `ADMIN_WHATSAPP_RECIPIENT_2`                                       | Worker                                                | Fase WhatsApp                                 | Conta, template aprovado e destinatários              | Ausentes inicialmente.                                                                                                                                               |

As flags TikTok negam a operação por padrão e habilitam cada capacidade
explicitamente. A flag do checkout é independente da autenticação de webhook.
O primeiro deploy mantém webhooks comerciais desconfigurados nos provedores.
Não há emissor fiscal ativo, split automático ou transferência de repasses.

## Exercício futuro com o bucket existente

Confira a aba **Credentials** de `collab-media` e use a origem base, região e
nome S3 fornecidos. As credenciais devem ficar no servidor. A Railway usa
virtual-host por padrão e pode indicar path-style para buckets legados.
O código exige HTTPS no modo remoto e bloqueia loopback no modo persistido
Railway. O bucket é privado e o original nunca recebe URL pública.
[Railway Object Storage](https://docs.railway.com/storage-buckets) · [Controles da aplicação](media-storage.md)

Antes do deploy da Web, autorize um teste pontual num terminal Linux privado
do operador. Extraia o SHA publicado, execute `npm ci --include=dev` com Node.js
24 e disponibilize as referências do bucket somente à sessão de teste.
O comando abaixo
gera PNG sintético com Sharp, confere o checksum da leitura assinada, recusa
leitura anônima e remove apenas o objeto criado por ele. Falha de acesso,
integridade ou limpeza impede o aceite do S3.

```sh
node --conditions=react-server --import tsx - <<'NODE'
const { createHash, randomUUID } = require('node:crypto');
const sharp = require('sharp');
const storage = require('./src/lib/server/media/storage.ts');
const key = `smoke-homologacao/${randomUUID()}.png`;
(async () => {
  await storage.assertMediaStorageReady();
  const bytes = await sharp({create:{width:80,height:80,channels:3,background:'#886644'}}).png().toBuffer();
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const origin = new URL(process.env.MEDIA_S3_ENDPOINT);
  const bucket = process.env.MEDIA_S3_BUCKET;
  if (process.env.MEDIA_S3_FORCE_PATH_STYLE === 'true') origin.pathname = `/${bucket}/${key}`;
  else { origin.hostname = `${bucket}.${origin.hostname}`; origin.pathname = `/${key}`; }
  try {
    await storage.putPrivateMediaObject({key, bytes, sha256, contentType:'image/png'});
    await storage.getVerifiedPrivateMediaBytes(key, sha256);
    const anonymous = await fetch(origin, {redirect:'error', signal:AbortSignal.timeout(10000)});
    await anonymous.body?.cancel();
    if (![403,404].includes(anonymous.status)) throw new Error('Acesso anônimo inesperado');
  } finally {
    await storage.removePrivateMediaObject(key);
  }
  try {
    const object = await storage.getPrivateMediaObject(key);
    object.Body?.destroy?.();
    throw new Error('Objeto ainda legível');
  } catch (error) {
    if (error?.$metadata?.httpStatusCode !== 404) throw error;
  }
  console.log('S3 privado, integridade e remoção confirmados.');
})().catch(() => { console.error('Teste S3 interrompido. Chave sintética para conferir limpeza:', key); process.exitCode = 1; });
NODE
```

Depois da Web, use apenas um produto sintético em rascunho. Pelo ADMIN, envie
PNG/JPEG/WebP estático, valide as variantes e confirme `404` na rota pública
para o rascunho. Teste leitura privada após reinício do mesmo artefato Linux.
Rejeite arquivo fora do limite ou com extensão/MIME incompatíveis. Remova o
vínculo no ADMIN, registre os IDs criados pelo teste e respeite o estado
`delete_pending` e a retenção. A limpeza física exige identificar os objetos
sintéticos e verificar ausência de vínculo ou uso antes de apagar somente suas
chaves. A conciliação automática de órfãos e exclusões permanece pendente.

## Inventário funcional

Estados nesta entrega `Validado`, `Aguardando homologação externa`, `Parcial`,
`Bloqueado por dependência externa` ou `Não implementado`. A validação funcional
citada usa os cenários do repositório e as evidências registradas no resultado
da Etapa 10.24. Mocks de testes não equivalem a aceite dos provedores.

| Módulo                                                        | Estado                            | Evidência e dependência                                                                                                                                           |
| ------------------------------------------------------------- | --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Home e vitrine demonstrativa                                  | Validado                          | Next.js, pacote de vitrine, pôster existente e navegação. Conteúdo e mídia locais em revisão seguem fora do release.                                              |
| Catálogo, artistas e categorias                               | Validado                          | DTO público, árvore, filtros, visibilidade e CRUD em PostgreSQL isolado. Catálogo remoto depende da identidade do banco.                                          |
| Variações, SKUs e estoque                                     | Validado                          | Reserva transacional e disputa pela última unidade. Precificação incompatível bloqueia venda.                                                                     |
| Carrinho e checkout                                           | Aguardando homologação externa    | Carrinho e jornada checkout com provedores simulados. Falta compra de teste oficial, sem cobrança real.                                                           |
| Better Auth e sessões                                         | Validado                          | Cadastro, verificação, login, recuperação, permissões e isolamento por usuário em PostgreSQL. Deploy mantém cadastro fechado.                                     |
| Painel e cadastro/edição de produtos                          | Validado                          | CRUD, concorrência e restrições de ADMIN/CUSTOMER. Smoke remoto após provisionamento.                                                                             |
| Mídia e Sharp                                                 | Aguardando homologação externa    | Processamento, acesso privado e S3Mock aprovados conforme testes locais. Exercício no bucket existente e runtime Linux ainda pendente.                            |
| Instagram                                                     | Bloqueado por dependência externa | Leitura server-only e fallback implementados. Faltam credenciais/outorga operacionais e janela de teste. O rascunho local do callback não integra este candidato. |
| Mercado Pago                                                  | Aguardando homologação externa    | Checkout Pro, idempotência, estado e assinatura exercitados com mocks. Teste oficial e simulador de webhook pendentes.                                            |
| Melhor Envio                                                  | Aguardando homologação externa    | Cotação, OAuth e sandbox isolados. Cotação sem compra de etiquetas. Renovação automática exige armazenamento de credenciais.                                      |
| TikTok Shop                                                   | Aguardando homologação externa    | Cliente, autorização, refresh, catálogo e fila com testes isolados. Falta Development Shop BR e app aprovado.                                                     |
| Pedidos multicanal, reservas e sincronização                  | Aguardando homologação externa    | Importação, ordenação de eventos, reconciliação e última unidade com PostgreSQL e API simulada.                                                                   |
| Financeiro, precificação e margem                             | Validado                          | `collab-pricing-v3` nos dois canais, valores efetivos, reembolso, resíduo e margem negativa. Snapshots históricos preservados.                                    |
| Fiscal                                                        | Parcial                           | Preparação e trilha de auditoria testadas. Emissor externo, aprovação contábil e habilitação comercial pendentes.                                                 |
| Notificações transacionais                                    | Aguardando homologação externa    | Outbox atômica, retries e recuperação com mocks. Entrega externa depende de remetente e destinatários autorizados.                                                |
| WhatsApp                                                      | Bloqueado por dependência externa | Adaptador implementado. Exige conta, template e destinatários aprovados para validação.                                                                           |
| Webhooks MP e TikTok                                          | Aguardando homologação externa    | Assinatura, idempotência, estado e filas exercitados localmente. Configure URLs e simulações oficiais somente na fase autorizada.                                 |
| Pós-venda TikTok                                              | Aguardando homologação externa    | Eventos parciais, reembolso e estoque exercitados com mocks.                                                                                                      |
| Logística TikTok                                              | Bloqueado por dependência externa | Pacotes, rastreio, etiquetas e expedição usam o marketplace. Falta confirmar a modalidade da conta no Seller Center.                                              |
| Conciliação financeira TikTok                                 | Aguardando homologação externa    | Extratos, ajustes, taxas e reembolsos exercitados com mocks. A prova depende dos extratos oficiais da loja.                                                       |
| Segurança e auditoria                                         | Validado                          | Guardas de servidor, autorização, segregação, Gitleaks e auditoria de dependências da etapa. Testes de borda ainda são parte do smoke remoto.                     |
| Split automático, emissor ativo e limpeza automática de mídia | Não implementado                  | A apuração de repasses é interna. Emissão, transferência e exclusão física automatizada estão fora deste release.                                                 |

Para R$ 100 de base, o preço do item é R$ 160, com R$ 96 devidos à artista
e R$ 32 para cada gestora antes dos encargos. Taxas e tributos reduzem
igualmente somente as gestoras, sem dupla dedução. Margem negativa bloqueia
fechamento e pedidos anteriores conservam a fórmula e os snapshots da venda.
Os trechos antigos de 40% e 50/50 no [modelo financeiro](financial-model.md)
descrevem versões legadas. A implementação vigente é `collab-pricing-v3`.

## Validação local da Etapa 10.24

O provisionador e seu teste usam `scripts/provision-homologation-admin.ts`,
`scripts/lib/homologation-admin.ts` e `tests/integration/homologation-admin.test.ts`.
O comando npm e a seleção do teste ficam em `package.json` e
`scripts/db-integration-test.mjs`. O e-mail aprovado foi incluído vazio em
`.env.example` e é lido pelo helper server-only em `src/lib/server/env.ts`.
O armazenamento reforçou HTTPS e endereçamento em
`src/lib/server/media/storage.ts`, com teste em `tests/media-processing-worker.ts`.
Os documentos existentes de autenticação, migrations, mídia, financeiro,
Worker e progresso agora remetem ao procedimento de homologação desta etapa.

O candidato foi montado a partir do SHA publicado, com apenas os arquivos
selecionados. Nenhum banco Railway, bucket remoto ou conta real foi usado.

| Comando                                                                                    | Resultado                                                                                                                                                                      |
| ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `npm test`                                                                                 | 196 aprovados. Inclui segurança, preços, margem, pedidos, pagamentos, frete, notificações e cliente TikTok simulado.                                                           |
| `npm run test:integration:db`                                                              | 32 aprovados em PostgreSQL 18.7, com jornada comercial e permissões também no Edge. O subprocesso `persisted-railway` com provedores simulados aprovou um cenário de checkout. |
| `npm run test:integration:db -- --auth`                                                    | 1 aprovado para autenticação, proteção do ADMIN e troca de senha.                                                                                                              |
| `npm run test:integration:db -- --homologacao-admin`                                       | 5 aprovados para TLS, alvo, autorização individual, concorrência, rollback, mesmas identidades de e-mail e login/logout isolados.                                              |
| `npm run test:integration:db -- --homologacao`                                             | 7 aprovados para ensaio e runner de migrações no PostgreSQL descartável.                                                                                                       |
| `npm run test:integration:media`                                                           | 1 cenário aprovado para upload, leitura, reinício do S3Mock e remoção.                                                                                                         |
| `npm run build:showcase` e `npm run test:showcase`                                         | Pacote da vitrine, pôster, navegação, carrinho, favoritos e rotas protegidas conferidos.                                                                                       |
| `npm run typecheck` e `npm run build`                                                      | Typecheck aprovado. Build Next.js 16.4.6 com `persisted-railway`, sem conexão PostgreSQL nem credenciais comerciais, 74/74 páginas.                                            |
| `npm audit --audit-level=moderate` e `npm run db:migrations:plan -- --ledger-state=absent` | Zero vulnerabilidades reportadas. Plano offline conferiu as 23 migrações e o hash do conjunto. O argumento simula um ledger vazio no plano local.                              |
| Gitleaks do CI e verificação do bundle estático                                            | Histórico com 26 commits, candidato e bundle público verificados, sem vazamentos. O bundle público não contém o DSN sintético de build.                                        |

O lint final passou em 442 arquivos. Antes da reexecução, o Biome
identificou desalinhamento em tabelas Markdown e o Next formatou o
`tsconfig.json` isolado da jornada. O lint final usou o arquivo versionado.

Na primeira rodada de navegador, faltou `COLLAB_NEXT_DIST_DIR`. A jornada e
a suíte de autenticação passaram com `.next-performance-validation-e2e`,
e a suíte PostgreSQL completa passou na reexecução. Os avisos de senha
inválida e usuário inexistente pertencem às asserções negativas.

O start local com a variável `PORT` respondeu HTTP 200 em `/politica-de-privacidade`.

A validação local cobre o código. A execução na Railway, o processamento
Sharp no artefato Linux publicado, a persistência no bucket existente e os
testes oficiais com credenciais de sandbox permanecem para as janelas
autorizadas.

## Validação do release na Etapa 10.25

| Comando ou verificação                                                                 | Evidência da branch isolada                                                                                                          |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `npm ci --offline --include=dev --no-audit --no-fund`                                  | 106 pacotes instalados a partir do lockfile.                                                                                         |
| `node --import tsx --test tests/media-processing.test.ts tests/media-security.test.ts` | 5 aprovados, incluindo a execução server-only do processamento de mídia.                                                             |
| `npm run test:integration:db -- --homologacao-admin`                                   | 5 aprovados em PostgreSQL 18.7 descartável, incluindo TLS, rollback, concorrência e login/logout com credencial independente.        |
| `npm run build` e `npm run typecheck`                                                  | Build `persisted-railway` com 74/74 páginas e typecheck aprovado. PostgreSQL indisponível e integrações desativadas durante o build. |
| Start local e `GET /politica-de-privacidade`                                           | HTTP 200 em loopback, sem acesso a PostgreSQL nem credenciais comerciais.                                                            |
| `npm run lint` e `git diff --check`                                                    | Candidato e diff sem erros.                                                                                                          |
| `npm audit --audit-level=moderate`                                                     | Zero vulnerabilidades reportadas.                                                                                                    |
| `npm run db:migrations:plan -- --ledger-state=absent`                                  | 23 migrações conferidas offline com o manifesto aprovado. Nenhum SQL alterado.                                                       |
| Gitleaks e bundle público                                                              | Candidato e histórico Git conferidos. Sem segredos detectados. O DSN sintético está ausente do bundle.                               |

A comparação byte a byte com o candidato da Etapa 10.24 localizou as diferenças
desta etapa somente na documentação. Reaproveitamos as evidências dos 196
testes unitários, 32 PostgreSQL, 7 de migrações, autenticação, S3Mock, Edge e
vitrine da seção anterior. O bucket existente e os provedores permanecem para
validação externa nas janelas autorizadas.

## Sequência operacional autorizável

1. Revise `git show --name-status release/railway-homologacao` e
   `git diff --check 38ee34c79c71ce0986f51dc94a4737938776caed..release/railway-homologacao`.
   Confirme que a branch contém somente o escopo do release e aprove o SHA
   indicado por `git rev-parse release/railway-homologacao`. As alterações
   locais de Instagram, Home, conteúdo, imagens e vídeos ficam fora do release.
2. Com autorização para publicação, envie apenas a branch e compare o SHA
   retornado pelo GitHub com o SHA aprovado. Preserve `main` e mantenha o
   autodeploy desligado.

   ```sh
   git push --set-upstream origin release/railway-homologacao
   git ls-remote --exit-code origin refs/heads/release/railway-homologacao
   ```

3. Em Bash, prepare o diretório de upload a partir do commit publicado.
   Substitua `<SHA_APROVADO>` pelo SHA completo homologado e interrompa se o
   commit publicado for diferente. Verifique o pôster, os SQL, as flags e o
   lockfile. Mantenha DDL e credenciais antigas fora do artefato.

   ```sh
   RELEASE_SHA='<SHA_APROVADO>'
   git fetch origin refs/heads/release/railway-homologacao || exit 1
   test "$(git rev-parse FETCH_HEAD)" = "$RELEASE_SHA" || exit 1
   RELEASE_DIR="$(mktemp -d)" || exit 1
   set -o pipefail
   git archive --format=tar "$RELEASE_SHA" | tar -xf - -C "$RELEASE_DIR" || exit 1
   ```
4. Valide S3 pelo procedimento anterior. Confira nas configurações da Web as
   referências ao banco privado, papel da aplicação, S3, HTTPS e bloqueios.
   Se o bucket, a rede, o ledger ou as flags divergirem, interrompa.
5. Com autorização de deploy, a partir do arquivo extraído, faça upload para
   o serviço existente. Use o comando abaixo, substituindo apenas o caminho
   e o SHA pelos aprovados. Preserve o mesmo SHA na Web e em qualquer Worker.
   [CLI de deploy](https://docs.railway.com/cli/up)

   ```sh
   railway up "$RELEASE_DIR" --path-as-root --project 0609ea19-1bcd-418e-8491-1864d27d11a7 --environment 73671de3-f464-4470-b377-7a99fe161ccd --service collab-web --message "Release $RELEASE_SHA"
   railway deployment list --project 0609ea19-1bcd-418e-8491-1864d27d11a7 --environment 73671de3-f464-4470-b377-7a99fe161ccd --service collab-web --limit 1
   curl --fail --silent --show-error --output /dev/null --write-out '%{http_code}\n' https://collab-web-homologacao.up.railway.app/politica-de-privacidade
   ```

6. Confirme deployment correto, HTTPS válido, liveness 200 e proteção do host.
   Valide o catálogo persistido com a fonte aprovada. Em caso de falha do banco,
   investigue a rede, o marcador e o ledger. Pause a liberação a revisores.
7. Com autorização separada para o ADMIN, abra SSH na **nova instância Web**
   do SHA aprovado, com `scripts/`, `src/` e dependências disponíveis. Confirme
   no painel o deployment e identifique a instância antes de conectar. O
   `collab-migrator` antigo permanece uma evidência operacional e não contém
   o binário/script atualizado. A sessão Web usa o papel da aplicação, que
   deve conseguir inserir usuário/credencial e bloquear a tabela de usuários.

   ```sh
   railway ssh --project 0609ea19-1bcd-418e-8491-1864d27d11a7 --environment 73671de3-f464-4470-b377-7a99fe161ccd --service collab-web --deployment-instance <ID_INSTANCIA_APROVADA>
   ```

   Em Bash interativo dentro da instância aprovada, forneça o e-mail autorizado
   apenas à sessão, sem eco e sem colocá-lo na linha de comando. Informe o mesmo
   endereço quando solicitado, nome e senha nova de homologação, com confirmação.

   ```sh
   test -f scripts/provision-homologation-admin.ts || exit 1
   node -p 'require.resolve("tsx")' >/dev/null || exit 1
   IFS= read -r -s -p 'E-mail administrativo previamente aprovado: ' COLLAB_HOMOLOGATION_ADMIN_APPROVED_EMAIL
   printf '\n'
   export COLLAB_HOMOLOGATION_ADMIN_APPROVED_EMAIL
   npm run homologacao:admin:create -- --apply
   unset COLLAB_HOMOLOGATION_ADMIN_APPROVED_EMAIL
   ```

   Sucesso cria somente a conta inicial e sua credencial. Pare diante de alvo,
   SSL, e-mail, origem, ledger ou usuários divergentes. Não tente contornar a
   recusa por UPDATE no banco. [SSH Railway](https://docs.railway.com/cli/ssh)

8. Valide login/logout em HTTPS, revogação da sessão e acesso ADMIN. Em sessão
   anônima, verifique redirecionamento do painel, rejeição do cadastro público
   e bloqueio de API privada. Valide também um CUSTOMER sintético previamente
   autorizado por procedimento de operador, mantendo cadastro público falso.
   Acesso indevido, cookie inseguro ou fuga de escopo interrompem a liberação.
9. Confira catálogo, categorias, produto e imagem sintéticos, estoque reservado,
   dashboard, pedidos, financeiro e fiscal em preparação. Confirme que nenhum
   SKU ativo tem preço incompatível com a versão `collab-pricing-v3` usando
   [a consulta somente leitura já preparada](progresso-tiktok-shop.md#2-railway).
   Rode o exercício de
   mídia, incluindo rascunho privado e leitura após reinício. Não finalize
   pedidos, publique anúncios externos ou gere cobranças nessa fase.
10. Configure o Worker do mesmo SHA, sem `--send` e com flags intactas. O smoke
    sem integrações confirma a saída controlada e usa somente dados sintéticos.
    Quando houver uma fila autorizada, use o comando contínuo da tabela e,
    para o deploy manual do Worker, o mesmo `railway up` qualificado com
    `--service collab-worker`. Pare se houver envios, credenciais cruzadas ou
    processamento não autorizado.
11. Homologue Mercado Pago e Melhor Envio em janelas separadas. Use comprador,
    cartão e vendedor de teste oficiais, `init_point` e simulador de webhook
    em etapas separadas. A compra de teste não dispara webhook automaticamente.
    Melhor Envio deve cotar no sandbox, sem compra de etiquetas. Confira
    reservas, cancelamento e ausência de efeito comercial no outro canal.
    [Configuração e limites TTS 24.1](progresso-tiktok-shop.md#tts-241--checkout-de-teste-em-runtime-otimizado)
12. Homologue TikTok primeiro com conexão e leitura no Development Shop BR.
    Depois, com autorizações independentes, use a ordem, flags e critérios do
    [plano TikTok](progresso-tiktok-shop.md#5-ativação). Homologue Instagram
    depois de validar autorização, URL HTTPS e permissões de leitura. Use o
    procedimento presente no SHA aprovado. Variante local do callback exige
    revisão própria antes de publicação.
13. Prepare a checklist de production apenas após aceite de Web, S3, isolamento,
    alertas e integridade comercial. Confirme backup, restore, rollback, papéis,
    domínios, credenciais exclusivas, fiscal e janelas dos provedores. A entrada
    em production e cada flag externa dependem de nova autorização.
14. Concluído na Etapa 10.29. As evidências foram conferidas e arquivadas fora
    do Git. O deployment `a8a0f1c3-cb72-4d02-92e7-4f8643541f61` do
    `collab-migrator` terminou em `REMOVED`. O serviço continua cadastrado.

## Checklist operacional após a Etapa 10.29

- [x] Web de homologação em `SUCCESS`, no SHA
      `fff4576c28f52e5139ba9ce26455341d0510f150`, com acesso por SSH e bloqueio
      público na borda. PostgreSQL privado, volume e bucket ativos.
- [x] Backup custom, inventário e restauração conferidos pelos hashes.
      Evidências do clone e das 23 migrações guardadas fora do Git. Ledger da
      homologação completo, sem sessões ou locks do migrator. Web e Worker
      referenciam o PostgreSQL privado diretamente.
- [x] Deployment do migrator desligado, serviço preservado e Worker sem deploy.
      O ADMIN existente continua em localhost. O provisionamento na Railway
      foi adiado.
- [ ] Em janela autorizada, iniciar pelas integrações do site. Preparar
      catálogo/estoque sintéticos e credenciais oficiais de teste, validar
      checkout Mercado Pago e seu webhook de teste, sem cobrança real. Definir
      o acesso autorizado aos endpoints externos antes de registrar os webhooks.
- [x] Etapa 10.33. As sete variáveis do Melhor Envio Sandbox foram gravadas
      somente no `collab-web` de `homologacao`, em lote com `replace: false`
      e `skipDeploys: true`. As demais variáveis foram conferidas. O checkout
      Mercado Pago e as oito flags TikTok permaneceram desabilitados.
      O deployment `bae52e24-c8ca-4d0a-855f-df017972bf80` permaneceu em
      `SUCCESS` durante a gravação.
- [x] Etapa 10.34. O release `fff4576c28f52e5139ba9ce26455341d0510f150`
      foi publicado no `collab-web` de `homologacao`. O deployment
      `83c6e0bf-8106-45f6-a045-0786b9e0836f` chegou a `SUCCESS` e
      carregou as sete variáveis do Melhor Envio Sandbox. A função
      `quoteKnownMelhorEnvioPackage` cotou no runtime um pacote sintético de
      20 × 15 × 10 cm, 300 g e valor segurado de R$ 100,00, de 28616-095 para
      20040-002. Correios PAC, R$ 15,45 em 6 dias. Correios SEDEX, R$ 19,00 em 2 dias.
      Mercado Pago e as oito flags TikTok seguiram desabilitados.
      Cotação Melhor Envio Sandbox pelo servidor Railway aprovada.
- [ ] Etapa 10.35 adiada. A cotação na vitrine depende de catálogo publicado
      com SKU ativo, estoque, preço `collab-pricing-v3` validado, mídia primária
      e perfil de embalagem. A homologação ainda carece dos pré-requisitos de
      catálogo e validação administrativa. O túnel SSH atual retorna HTTP 403
      na checagem de origem da cotação. Retomar quando houver catálogo elegível
      e acesso privado compatível com a checagem de origem.
- [ ] Antes de liberar o Melhor Envio em produção, validar a renovação segura
      dos tokens OAuth com credenciais exclusivas de produção e persistência
      protegida do novo par no servidor. Manter a renovação automática bloqueada
      até que essa persistência esteja disponível.
- [ ] Depois, homologar TikTok primeiro em autorização e leitura no Development
      Shop BR. A conexão via dashboard da Railway depende de acesso ADMIN
      naquele ambiente. O login de localhost é de outro ambiente. Para Instagram,
      confirmar outorga Meta, origem HTTPS e callback antes da homologação.
      Manter as integrações e o Worker desligados fora das janelas autorizadas.
- [x] Etapa 10.37.1. Web de `production` criada como serviço vazio
      `collab-web-8xY6`, nome atribuído pela Railway. Railpack com Node 24,
      build `npm run build`, start `npm run start -- --hostname 0.0.0.0`
      e liveness `/politica-de-privacidade`. Catálogo `persisted-railway`,
      `BETTER_AUTH_URL=https://www.collablumiar.com.br`, checkout, cadastro
      público, notificações e as oito flags TikTok desabilitados. Sem fonte
      vinculada, credenciais de integrações ou deployment.
- [x] Domínio `www.collablumiar.com.br` com DNS verificado na Railway,
      certificado HTTPS válido e destino na porta `3000`.
  - CNAME `www` → `7wwaapfz.up.railway.app`.
  - TXT `_railway-verify.www` → `railway-verify=c0c9427dbd153b03588a94b8d5d64063029a530aef98c4796b73552c50811dc6`.

- [ ] Antes do primeiro deploy da Web de `production`, autorizar a configuração
      da conexão privada da aplicação, os segredos restantes e a carga do
      catálogo comercial e das mídias reais. O redirecionamento HTTPS do
      domínio raiz para `www` fica para outra janela.
- [x] Etapa 10.38.1. Identidade do PostgreSQL 18.6 de `production` reconfirmada
      em leitura. Backup custom com SHA-256 conferido na origem e no arquivo,
      inventário e restauração validados em PostgreSQL 18.7 descartável.
      Evidências e comandos do ensaio guardados em diretório protegido no
      LocalAppData, fora do Git e do OneDrive.
- [x] Ensaio de `production` com o manifesto canônico `0000–0022` e o executor
      existente. A guarda rejeitou evidência de outro ambiente e cópia sem o
      marcador esperado antes de DDL. Preflight somente leitura com 23 pendentes,
      23 aplicadas na cópia, 23 conferidas no ledger e reexecução com zero
      reaplicações. Contêiner e rede descartáveis removidos.
- [x] Etapa 10.38.2. Banco de `production` identificado pelo backup válido
      da Etapa 10.38.1. Marcador `COLLAB_RAILWAY_PRODUCTION_7438B82C` conferido.
      Papéis `collab_migrator_production` e `collab_app_production` autenticados
      por TLS no túnel privado. Somente o migrador pode criar no schema
      `public`. Credenciais exclusivas protegidas por DPAPI no LocalAppData.
- [x] Dry-run de produção em transação somente leitura. O manifesto canônico
      confirmou 23 pendências, zero aplicações e ausência do ledger.
      Evidências e runner de produção guardados fora do Git e do OneDrive.
- [x] Etapa 10.38.3. Aplicadas as 23 migrações canônicas `0000–0022` somente
      em `production`, após revalidação do backup, identidade, marcador e
      fingerprint. Ledger com 23 IDs e checksums conferidos e zero pendências.
      Schema com 63 tabelas, zero índices inválidos, zero constraints pendentes
      de validação e trigger de reservas ativo. O papel da aplicação lê o
      ledger e opera o catálogo sem permissão de DDL ou escrita no ledger.
      Verificação pós-migração em leitura, com evidência no LocalAppData.
      Serviços, volumes e buckets conferidos antes e depois nos três ambientes.
- [x] Etapa 10.39. Bucket privado `collab-media-production` criado somente
      em `production`. Infraestrutura `sjc`, API S3 `auto`, HTTPS e estilo
      virtual-host. Sete configurações S3 conferidas no `collab-web-8xY6`,
      com credenciais exclusivas referenciadas ao bucket e sem deploy.
      Smoke sintético no SHA aprovado, com Node 24.24.0 e Sharp 0.35.5.
      HeadBucket e upload aprovados, leitura autenticada com SHA-256 igual,
      leitura anônima HTTP 403, exclusão confirmada por HTTP 404 e listagem
      autenticada com zero objetos antes e depois.
- [x] Etapa 10.40. Comandos preparados no worktree isolado. O provisionador
      reutiliza a criação transacional do primeiro ADMIN e exige o alvo
      privado de `production`, `COLLAB_RAILWAY_PRODUCTION_7438B82C`, TLS,
      ledger canônico, cadastro público desligado e aprovação individual.
      A senha nova é lida sem eco. A guarda de `homologacao` foi preservada.
- [x] Transferência preparada com manifesto e SHA-256. A exportação lê apenas
      artistas, categorias, produtos, SKUs, disponibilidade, custos e cenários
      v3, embalagens e originais protegidos com checksum. Contas, sessões,
      credenciais, pedidos, ledger, movimentos históricos e modo de
      apresentação local ficam fora do lote. Reservas, alocações pendentes,
      mídia sem original verificável e conflitos de IDs/SKUs bloqueiam a carga.
- [x] Testes direcionados. Cinco do provisionador compartilhado em PostgreSQL
      descartável e três da transferência, incluindo repetição sem movimento
      duplicado, guarda de alvo e validação do original sintético e da regra v3.
      Biome e typecheck limitados aos arquivos atingidos.
- [ ] Após autorização, disponibilizar os comandos preparados em runtime
      privado de produção com `DATABASE_URL` do papel da aplicação,
      `BETTER_AUTH_SECRET` exclusivo e `COLLAB_PRODUCTION_ADMIN_APPROVED_EMAIL`.
      Executar `npm run production:admin:create -- --apply` e informar a senha
      nova no terminal privado. A tabela `user` precisa estar vazia.
- [ ] Em janela autorizada, exportar o lote pelo ambiente protegido do ADMIN
      local com `npm run catalog:transfer -- --export LOTE`, validar via
      `npm run catalog:transfer -- --validate LOTE` e guardar fora do Git e do
      OneDrive. Para aplicar em produção, informar o ADMIN validado em
      `COLLAB_PRODUCTION_CATALOG_ADMIN_ID`, aprovar o SHA-256 do lote em
      `COLLAB_PRODUCTION_CATALOG_APPROVED_SHA256` e executar
      `npm run catalog:transfer -- --apply LOTE SHA256`. A carga preserva
      rascunhos e prepara publicação somente depois de mídia e preço válidos.
      Aprovações locais de preço não carregam IDs de usuários. O ADMIN de
      produção assume a aprovação das configurações v3 no lote autorizado.
- [x] Etapa 10.40.1. Exportado e validado o lote `catalogo-inicial` no
      LocalAppData, com ACL privada e SHA-256 em `SHA256SUMS`. Origem local
      em leitura, sem reservas ativas. O exportador aceita o esquema local
      anterior à visão de estoque multicanal, sem executar migrations.
      Inventário de 1 artista, 1 categoria, 1 vínculo, 1 produto em rascunho
      e 8 imagens originais verificadas. Gente de Madeira segue em rascunho
      sem SKU, estoque comercial, preço v3 validado ou perfil de embalagem.
- [x] Candidato local de produção a partir do release aprovado. Inclui os
      scripts da Etapa 10.40, capa com vídeo e favicon, com catálogo persistido.
      Os arquivos do lote e as mídias particulares dos cadastros permanecem
      no pacote privado. O modo de apresentação local fica fora do candidato.
      Build do candidato aprovado com 74/74 páginas e typecheck concluído,
      usando configuração fictícia de compilação sem acesso ao PostgreSQL.
      O teste do socket confirmou loopback e destino PostgreSQL canônico.
- [x] Etapa 10.40.2. Segredo Better Auth de produção gerado com 48 bytes
      aleatórios, protegido com DPAPI no LocalAppData e configurado
      exclusivamente no `collab-web-8xY6` com `replace: false` e
      `skipDeploys: true`. A conferência confirmou o mesmo segredo no
      serviço, as demais variáveis preservadas e a Web sem deploy.
- [x] Primeiro ADMIN de produção provisionado pelo executor do candidato
      `a0b80c3360e31c274c1e65415dc7e10e1481ad47`, usando o mesmo segredo
      da Web, o papel da aplicação, TLS, marcador e ledger validados.
      Confirmados um ADMIN com e-mail verificado, uma credencial e zero
      sessões. Cadastro público e integrações seguem desabilitados.
- [x] Lote `catalogo-inicial` revalidado com oito imagens e SHA-256
      `edb64997cd783b949834c16b34041bf5cb8c8152b57f8cfdedf8a08d9c5eae65`.
      Gente de Madeira permanece em rascunho no lote.
- [x] Etapa 10.40.2. A tentativa de importação parou com `ARRAY_REMOVED`
      antes de gravar catálogo ou imagens. A conferência em leitura
      confirmou catálogo e bucket vazios. Evidências privadas no
      LocalAppData, fora do Git.
- [x] Etapa 10.40.3. A consulta de mídias passou a vincular arrays como
      parâmetros `uuid[]`. Três testes de transferência passaram e a
      reexecução da CLI manteve vínculos, mídias e rascunhos no ambiente
      descartável.
- [x] Etapa 10.40.4. A finalização de produtos sem imagem principal usa a
      mesma parametrização. O importador ficou sem chamadas `tx.array()`.
      Em PostgreSQL 18.7 e S3 descartáveis, duas execuções da CLI mantiveram
      dois rascunhos e os checksums das imagens. A reexecução removeu a
      marcação principal legada apenas do produto previsto e manteve dois
      vínculos e dez objetos, sem duplicidades.
- [x] Etapa 10.40.5. Lote `catalogo-inicial` importado no PostgreSQL de
      `production` com o candidato `4c7f166b8ca56458ebb3e7a6ebb81d0d87a88308`. Marcador,
      identidade do banco, TLS, ledger, ADMIN existente e SHA-256 do
      lote reconfirmados antes da gravação.
      Conferidos 1 artista, 1 categoria, 1 produto e 1
      vínculo de categoria. Gente de Madeira permanece em rascunho. As 8 imagens
      originais tiveram os checksums SHA-256 confirmados no bucket privado
      `collab-media-production`, com 32 variantes e 40 objetos
      distintos no total. Os 8 vínculos de mídia foram conferidos sem
      duplicidades. A Web permanece sem deploy e as integrações
      seguem desabilitadas.

- [x] Etapa 10.41. O candidato `4c7f166b8ca56458ebb3e7a6ebb81d0d87a88308`
      foi publicado apenas na branch `codex/release-producao`. A `main`
      permaneceu no SHA-base. O Secret Scan aprovou o SHA publicado.
      [Secret Scan](https://github.com/mariafferrazz/collab-lumiar/actions/runs/48601764884)
- [x] Etapa 10.41. O CI do SHA inicial reprovou a formatação da lista DNS.
      Typecheck e build ficaram sem execução naquele SHA. A correção foi
      aprovada na Etapa 10.41.1.
      [CI inicial](https://github.com/mariafferrazz/collab-lumiar/actions/runs/48601764882)

- [x] Etapa 10.41.1. A correção publicada em `codex/release-producao` no
      SHA `dd1a3578cae8b8c44253e797d6ee1674a7accddc` alterou apenas a
      formatação da lista DNS. CI e Secret Scan aprovaram o SHA. A
      `main` permaneceu no SHA-base.
      [CI](https://github.com/mariafferrazz/collab-lumiar/actions/runs/48603469647)
      [Secret Scan](https://github.com/mariafferrazz/collab-lumiar/actions/runs/48603469841)
- [x] Primeiro deploy de `collab-web-8xY6` em `production` concluído em
      `SUCCESS` pelo `git archive` desse SHA, com upload manual e
      autodeploy desligado. `DATABASE_URL` privado verificado com o papel
      `collab_app_production` e TLS. O runtime confirmou o marcador
      `COLLAB_RAILWAY_PRODUCTION_7438B82C`, o ledger e o catálogo persistido.
      [Deployment](https://railway.com/project/0609ea19-1bcd-418e-8491-1864d27d11a7/service/576f246e-ff02-4869-9497-f0a9190e4ae2?id=fb206554-6c2b-4297-bfd8-6842f9a96335)
- [x] No domínio HTTPS `www.collablumiar.com.br`, Home, catálogo, login e
      healthcheck retornaram HTTP 200 pelo acesso de validação. O login
      do ADMIN existente abriu o painel e o detalhe do produto. Foram
      conferidos os SHA-256 dos oito originais no S3 e das oito imagens
      da galeria servidas no ADMIN. O logout revogou a sessão do teste.
      A prévia de vitrine permanece exclusiva do ambiente local.
- [x] Gente de Madeira permanece em rascunho e fora da Home e do catálogo
      público. A rota do produto exibiu a página de não encontrado do
      Next.js com HTTP 200 por streaming. As oito rotas públicas de
      imagem retornaram 404. O acesso temporário de validação foi
      revogado e a borda retornou 403 até a Etapa 10.42. Checkout, cadastro
      público e integrações seguem desabilitados. Serviços e deployments
      de development e homologação foram preservados.

- [x] Etapa 10.42. Removido somente o bloqueio temporário de acesso público
      de `collab-web-8xY6` em `production`. O deployment
      `fb206554-6c2b-4297-bfd8-6842f9a96335` continuou em `SUCCESS`
      no SHA `dd1a3578cae8b8c44253e797d6ee1674a7accddc`, com autodeploy
      desligado.
- [x] Home, catálogo, Artistas e login responderam HTTP 200 no domínio
      oficial. Navegação conferida em desktop e no modo mobile de 390 px,
      incluindo o menu e os links para Produtos e Artistas, sem rolagem
      horizontal. O ADMIN redirecionou visitantes para o login e o acesso
      anônimo à mídia administrativa retornou HTTP 401.
- [x] Gente de Madeira permaneceu em rascunho, ausente da Home e do catálogo
      público. Sua rota mostrou a página de não encontrado do Next.js e
      as oito rotas públicas de mídia retornaram HTTP 404. Cadastro público,
      checkout e integrações comerciais continuam desabilitados. Development
      e homologação conservaram os deployments existentes.

- [x] Etapa 10.43. Em **Produtos → Exportar para Meta**, o ADMIN pode
      conferir produtos elegíveis, SKUs exportáveis e impedimentos antes
      de baixar o CSV. A consulta usa somente leitura do PostgreSQL,
      no catálogo persistido da Railway com a origem HTTPS comercial.
- [x] O CSV usa uma linha e um ID estável por variação. O link abre o SKU
      correspondente, a taxonomia da COLLAB vai em `product_type`, o
      preço vem de `collab-pricing-v3` e o saldo livre para o site
      determina `in stock` ou `out of stock`. Para exportar, os produtos
      publicados precisam de SKU ativo, preço validado, categoria, embalagem e
      imagem principal pronta. As imagens JPEG de pelo menos 500 × 500 px
      usam a mesma checagem pública de publicação.
      [Referência de feeds da Meta](https://developers.facebook.com/documentation/ads-commerce/catalog/reference)
- [x] Onze testes direcionados passaram, incluindo PostgreSQL descartável
      e as regras de mídia. Build e typecheck aprovados. O smoke do
      build confirmou redirecionamento do download anônimo para o login
      e ausência da rota JPEG de catálogo no modo demonstrativo.
- [ ] Para homologar a importação, disponibilizar a branch aprovada e
      carregar o CSV manualmente em **Catálogo → Fontes de dados → Feed
      de dados**. Reutilizar a mesma fonte nas próximas cargas e revisar
      itens já cadastrados que deixaram de aparecer no arquivo. A
      taxonomia oficial da Meta pode ser complementada no Commerce Manager.

- [x] Etapa 10.43.1. O ADMIN pode publicar um produto real com categoria,
      conteúdo e imagem principal pronta enquanto completa preço, SKU,
      estoque e embalagem. O produto aparece na Home, no catálogo, nas
      categorias e no perfil da artista. Sem preço validado, a vitrine
      mostra **Preço a definir** e oferece consulta pelo atendimento.
      Rascunhos e suas mídias continuam privados.
- [x] A elegibilidade comercial é validada no servidor para carrinho,
      reserva, frete, checkout e CSV Meta. Em PostgreSQL descartável,
      o teste direcionado confirmou a publicação sem preço, as imagens
      públicas, a exclusão do CSV e a liberação após completar os dados.
- [x] A Etapa 10.46 aplicou `0023_collab_storefront_publication` em
      produção pelo runner autorizado. O ledger passou a ter 24 entradas
      e os status de publicação foram preservados.

### Etapa 10.44 · SEO e release com 24 migrações

- [x] O sitemap de produção inclui Home, catálogo, artistas, categorias,
      atendimento e produtos publicados, inclusive os que estão só em
      vitrine. Rascunhos e rotas privadas ficam fora do sitemap. Políticas
      institucionais provisórias mantêm `noindex`.
- [x] A indexação exige o ambiente Railway `production`, o catálogo
      `persisted-railway` e a origem oficial em `BETTER_AUTH_URL`.
      Development, homologação, localhost e demo bloqueiam indexação.
      As páginas públicas usam canonical, Open Graph e dados estruturados
      sem anunciar ofertas, preços ou disponibilidade. A Home e os metadados
      contextualizam o artesanato de Lumiar e Nova Friburgo.
      [Sitemap no Next.js](https://nextjs.org/docs/app/api-reference/file-conventions/metadata/sitemap)
      [Diretiva noindex no Google](https://developers.google.com/search/docs/crawling-indexing/block-indexing)

- [x] Lint, build sem banco acessível, três testes de SEO, dois do CSV Meta,
      um do JPEG comercial e um de integração PostgreSQL passaram. O ensaio partiu do ledger de 23 migrações,
      aplicou somente a 0023, confirmou o ledger de 24 e reexecutou sem
      reaplicar. Preservou os registros, os rascunhos e os vínculos de
      imagem. As verificações HTTP no build confirmaram `robots.txt`,
      sitemap dinâmico, SEO de uma peça sem preço e proteção de rotas
      privadas, em configurações simuladas de produção e homologação.

#### Procedimento usado na Etapa 10.46 · backup, migração e validação

1. Fixar o SHA local validado desta branch e guardar o SHA e o deployment
   anterior `dd1a3578cae8b8c44253e797d6ee1674a7accddc` /
   `fb206554-6c2b-4297-bfd8-6842f9a96335`. Após autorização, publicar
   a branch isolada e aguardar CI e Secret Scan no SHA que será usado
   no deploy. Manter autodeploy, checkout, cadastro e integrações desligados.
2. Iniciar uma janela sem escritas da Web, do ADMIN ou dos workers e
   registrar a identidade do PostgreSQL 18 de `production`, por TLS
   no túnel privado. Conferir o marcador
   `COLLAB_RAILWAY_PRODUCTION_7438B82C`, o fingerprint, o papel
   `collab_migrator_production` e o ledger com 23 IDs e checksums
   aprovados. O papel `collab_app_production` continua com leitura
   do ledger e sem DDL. Inventariar o catálogo, os rascunhos, vínculos
   de mídia e objetos referenciados no bucket privado.
3. Gerar **novo** backup com `pg_dump --format=custom` na sessão privada.
   Guardar dump, SHA-256 e evidência de identidade no LocalAppData,
   fora do Git e do OneDrive. Restaurar com `pg_restore --exit-on-error`
   em PostgreSQL 18 descartável antes da aplicação e conferir dados,
   ledger, permissões e vínculos de mídia. Registrar em separado as
   permissões e o marcador do banco que não estejam no dump. Preservar
   os objetos no S3 durante a janela.
4. Preparar uma cópia do `run-production-migrations.ps1` protegido da
   Etapa 10.38.2 para usar o arquivo do SHA aprovado, as evidências do
   novo backup, o manifesto com 24 entradas e a aprovação desta janela.
   Preservar as guardas de ambiente, fingerprint, TLS, lock e checksum.
   Exercitar essa cópia no ensaio descartável. Executar `-Mode dry-run`
   na sessão do operador e prosseguir somente se a única pendência
   for `0023_collab_storefront_publication`. Com autorização vinculada
   ao novo manifesto e ao backup, executar `-Mode apply -Approval`
   com aprovação fornecida privadamente. Conferir o ledger com 24
   entradas, zero pendências e os mesmos registros, rascunhos e referências.
5. Publicar a Web por arquivo do SHA aprovado conforme a Etapa 10.41.1.
   Confirmar o healthcheck, a Home, o catálogo, o login e a privacidade
   do ADMIN e dos rascunhos. Conferir `/robots.txt`, `/sitemap.xml`,
   canonical, Open Graph e JSON-LD no domínio oficial antes de
   liberar escritas. Após a validação, enviar `/sitemap.xml` ao
   Search Console já verificado.

#### Rollback da atualização 0023

- Se a migração falhar antes do commit da transação, conferir que o ledger
  continua com 23 entradas e retomar o deployment anterior.
- Com a migração registrada, preferir corrigir a Web mantendo o ledger
  com 24 entradas. O deployment anterior exige 23 por igualdade exata.
  Para voltar ao par anterior, manter a janela sem escritas, validar a
  restauração do backup pré-migração em destino separado com 23 entradas
  e obter autorização para trocar a conexão privada e reativar o
  deployment anterior. Conferir marcador, papéis, registros e mídia em
  seguida. Se houve escritas após o backup, guardar uma cópia atual e
  reconciliar as mudanças antes da troca. Preservar S3 e o ledger,
  sem apagar manualmente a entrada da 0023.

### Etapa 10.45 · Preparação da atualização de produção

- [x] Backup protegido restaurado em PostgreSQL 18 descartável. O ensaio
      preservou os registros e os vínculos de mídia ao passar de 23 para
      24 entradas no ledger. O dry-run de produção indicou somente a
      `0023_collab_storefront_publication`.
- [x] Candidato publicado em branch isolada com CI e Secret Scan aprovados.
      A operação guardou as evidências e credenciais fora do Git.

### Etapa 10.46 · Migração e deploy da nova vitrine

- [x] A manutenção suspendeu o acesso público antes do dry-run final.
      O runner aplicou exclusivamente a `0023_collab_storefront_publication`.
      O ledger passou a 24 entradas sem pendências. Os registros, as
      permissões da aplicação, os vínculos de mídia e o trigger de reservas
      foram preservados.
- [x] A Web foi publicada manualmente pelo SHA
      `9ec1753c5cacd61c84ba2567f4a4b387967374ed`. O deployment
      `71fe4fdc-e497-464a-884e-5793c7e20d95` terminou em `SUCCESS`.
- [x] A validação restrita conferiu healthcheck, Home, catálogo, login
      do ADMIN, preço opcional no formulário e o exportador Meta.
      O download respondeu HTTP 409 com zero SKUs elegíveis. A peça
      do lote inicial e suas oito mídias permaneceram privadas.
      O formulário foi conferido sem publicar o rascunho.
- [x] O acesso público foi restabelecido após o aceite. Home, catálogo,
      `robots.txt` e `sitemap.xml` responderam HTTP 200 no domínio oficial.
      Checkout, cadastro público e integrações comerciais ficaram
      desabilitados.
- [ ] Enviar o [sitemap de produção](https://www.collablumiar.com.br/sitemap.xml)
      ao Google Search Console.

### Etapa 10.47 · Revisão no GitHub

- [x] O [PR #7](https://github.com/mariafferrazz/collab-lumiar/pull/7)
      consolida o release e o registro da atualização. O merge para
      `main` depende de revisão e autorização.
- [ ] O Dependency Review recebeu HTTP 403 na comparação de dependências.
      A consulta autenticada ao mesmo endpoint reproduziu a falha e a
      página pública do repositório indica que o Dependency Graph está
      desativado. Para concluir a verificação, um administrador deve
      habilitar o grafo em **Settings → Advanced Security → Dependency Graph**
      e reexecutar o job antes de autorizar o merge. O workflow mantém a
      permissão de leitura e a política de severidade atuais.
      [Log do job](https://github.com/mariafferrazz/collab-lumiar/actions/runs/48630184698/job/149451680577)
      · [Estado do grafo](https://github.com/mariafferrazz/collab-lumiar/network/dependencies)
      · [Como habilitar o grafo](https://docs.github.com/en/code-security/how-tos/secure-your-supply-chain/secure-your-dependencies/enable-dependency-graph)

### Etapa 10.47.2 · Mídias de Elisa Quadros em produção

- [x] Os quatro originais foram incluídos no Git. A fotografia, a logo,
      o vídeo e o pôster estavam no checkout local e ficavam de fora
      do `git archive`. O SHA `313a8ecea7182f2db15a825b4a56f14f3860273c`
      entrou no [PR #7](https://github.com/mariafferrazz/collab-lumiar/pull/7)
      por fast-forward, preservando os commits anteriores.
- [x] [CI](https://github.com/mariafferrazz/collab-lumiar/actions/runs/48776805409)
      e [Secret Scan](https://github.com/mariafferrazz/collab-lumiar/actions/runs/48776805285)
      passaram para esse SHA antes do upload manual do `git archive`.
      O deployment `1a893b37-9cd8-4bca-b256-72e2132fea27` do
      `collab-web-8xY6` terminou em `SUCCESS`, com HTTP 200 no
      healthcheck. O autodeploy segue desativado.
- [x] No domínio oficial, os quatro arquivos responderam HTTP 200 e
      seus SHA-256 coincidiram com os originais. O MP4 respondeu HTTP
      206 a um pedido de intervalo. No Edge, a transição para a logo
      funcionou na Home e em Artistas, e o botão do perfil reproduziu
      o vídeo com o pôster original.
- [x] Em emulação móvel de 390 px no Edge, a fotografia e o pôster
      renderizaram, e Home, Artistas e perfil ficaram sem rolagem
      horizontal. A publicação preservou o design e dispensou migração,
      importação de dados ou mudanças no ambiente local.

### Etapa 10.50 · Home dinâmica e catálogo Botánē

- [x] Backup lógico de produção protegido fora do Git. A restauração em
      PostgreSQL 18 descartável conferiu 62 relações, o ADMIN, as permissões
      e o histórico do ledger. A única pendência foi
      a migração aditiva 0024 de logo de artistas. O ensaio aplicou a entrada
      e verificou as 25 migrações, os registros e o trigger de reservas.
- [x] O backup confirmou Gente de Madeira já publicado em produção. Seu
      registro, estado e mídias ficam fora da transferência incremental.
- [x] Lote incremental conferido com Adriana Cezar, Farmácia Natural, três
      produtos, 14 variações e 25 imagens originais. Onze imagens mantêm seus
      vínculos individuais com variações. O lote contém apenas os cadastros
      novos e conserva os três produtos em rascunho.
- [x] Os produtos Botánē entraram em rascunho para revisão de rótulos
      e composições. A Etapa 10.54 publicou os itens como vitrine com
      descrições revisadas e seleção das fotos aptas para exibição.
- [x] CI e Secret Scan aprovados no SHA `9ab1fe879727e621089f048e69f71ff4982684c6`.
      O dry-run em produção confirmou a 0024 como única pendência. O runner
      aplicou a migração e confirmou o ledger de 25 entradas e as permissões.
      [CI](https://github.com/mariafferrazz/collab-lumiar/actions/runs/48849052346)
      · [Secret Scan](https://github.com/mariafferrazz/collab-lumiar/actions/runs/48849052343)
- [x] Deploy manual `ed76fbdb-19a0-4cba-8287-2b49eb324c16` do
      `collab-web-8xY6` concluído em `SUCCESS`. A importação conferiu os
      25 originais por checksum e preservou os registros existentes. O
      perfil público de Adriana usa os trechos originais da biografia sem
      alegações terapêuticas. O texto integral permanece no ambiente local.
- [x] ADMIN autenticado e três telas de cadastro em rascunho conferidos.
      As três páginas públicas e as 23 mídias de produto ficaram privadas.
      A configuração original da borda foi restaurada. Home, catálogo,
      Adriana, Elisa, Gente de Madeira, sitemap e robots responderam
      HTTP 200. Checkout, cadastro público e integrações comerciais
      permaneceram desabilitados.

### Etapa 10.51 · Sincronização das fotos da Home

- [x] No localhost, as galerias próximas da área visível alternaram no
      mesmo intervalo de três segundos. Uma foto com carregamento atrasado
      manteve a anterior no seu card. O mouse pausou apenas o card sob o
      cursor, com retomada no próximo intervalo. Uma galeria com uma única
      foto permanece estática.
- [x] Foto e logo de Adriana são servidas pelos vínculos persistidos. As
      cópias removidas do Git tinham o mesmo SHA-256 dos originais
      verificados na importação. As mídias originais usadas pela rota de
      Elisa e os arquivos do vídeo da Home continuam versionados.
- [x] A sincronização entrou em produção na Etapa 10.52. Revisão e
      verificações da branch no
      [PR #7](https://github.com/mariafferrazz/collab-lumiar/pull/7).

### Etapas 10.52 a 10.55 · Vitrine pública e sincronização

- [x] Etapa 10.52. Deploy manual do SHA
      `a32e18141712920f443f983df5bac2facd0e8eca` em `SUCCESS` no
      `collab-web-8xY6`, deployment `517d65f1-73fe-4267-8231-0d1e8ce871f1`.
      O healthcheck retornou HTTP 200.
- [x] Etapa 10.53. O backup protegido foi restaurado em PostgreSQL 18
      descartável. Foram conferidos o ledger de 25 migrações e os checksums
      de 62 tabelas. Os 23 originais dos produtos Botánē foram conferidos
      no S3 de produção e correspondiam ao lote já transferido.
- [x] Etapa 10.54. Os três registros existentes da Botánē foram publicados
      como vitrine, com as 14 variações. Foram mantidas nove fotos dos
      inaladores, uma do Roll On e uma da Sinergia. As outras 12 fotos
      permanecem no armazenamento privado. Os textos e endereços públicos
      foram revisados. As fotos privadas retornaram HTTP 404 e os três
      produtos foram recusados na validação do carrinho.
- [x] Etapa 10.55. A Home, o catálogo e os perfis mostraram os quatro
      produtos e as duas artistas esperadas. No desktop, Gente de Madeira
      e o Inalador trocaram fotos já carregadas na mesma amostra do ciclo
      de três segundos. O mouse pausou só Gente de Madeira, que retomou
      junto do Inalador. Em 390 px foram verificados rolagem, sorteio a
      cada visita, carregamento de fotos e seleção de essência.
- [x] Etapa 10.55. A foto de Adriana enquadrou inteira, a biografia abriu
      e recolheu, e a foto trocou para a logo nos dois cartões de artistas.
      Quatorze arquivos do runtime de produção coincidiram por SHA-256 com
      o release publicado. A atualização do GitHub foi documental.
- [ ] Manter fora da vitrine as alegações, composições e fotos ainda
      pendentes de revisão. A leitura do saldo para o exportador Meta precisa
      de validação antes da homologação comercial.

### Etapa 10.56 · Conteúdo e galerias da Botánē

A comparação usou os três cadastros do localhost e seus registros em
produção. Os IDs dos produtos, imagens e 14 variações, a ordem das fotos,
a categoria Farmácia Natural e a artista coincidem. Os 23 originais
correspondem por SHA-256 entre os ambientes. O Roll On tem três rótulos
de opção por cor na vitrine. Os nomes completos e as referências
originais de foto por variação continuam identificáveis no catálogo local.

| Produto             | Fotos local / vitrine | Variações | Conteúdo publicado                                                                                                                                                                     |
| ------------------- | --------------------: | --------: | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Inalador nasal      |                 9 / 9 |         6 | Seis essências, notas aromáticas cadastradas, volume de 0,5 mL e modo de usar. O título e a descrição públicos omitem “grau terapêutico”. A fórmula completa aguarda o rótulo legível. |
| Roll On Natural     |                 9 / 1 |         8 | Frasco de 10 mL, aplicador esférico, oito opções, indicação de rótulo natural e vegano, uso e composição aromática conferida de Concentração, Calma, Verde e Azul.                     |
| Sinergia para Unhas |                 5 / 1 |         0 | Descrição integral, notas de orégano, melaleuca e lavanda, orientações da fabricante e frasco de 10 mL com conta-gotas.                                                                |

O Roll On mantém os nomes públicos Rosa-claro, Verde e Azul no seletor.
As referências locais “Imunidade”, “Respirando Melhor”, “Alívio Dor de
Cabeça” e “Regulando os Hormônios” aguardam revisão. O mesmo vale para
“Anti Stress, Sono, Foco e Mais” no título e no SEO local, os trechos sobre
ansiedade, prevenção de doenças, sintomas hormonais e alívio imediato,
e as declarações “sem parabenos” e “não testado em animais”. As instruções
de inalar e de aplicar em áreas específicas aguardam a orientação da
fabricante. As listas de Energia, Alegria, Mulher e Rosa-claro dependem de
rótulo legível e compatível com a formulação de cada opção.

Os arquivos abaixo permanecem no armazenamento privado. A proposta é
revisar o cadastro a partir da ficha da fabricante e usar fotografias
legíveis dos rótulos corrigidos, preservando os originais.

| Arquivo                                                    | Motivo específico para manter privado                                                                                                                              |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `roll-on1.png`                                             | A montagem exibe “Alívio da Dor de Cabeça” e menções a TPM e menopausa. As listas de Alegria e Rosa-claro divergem do cadastro.                                    |
| `roll-on2.png`                                             | Há menções a dor de cabeça, TPM, rinite, sinusite e asma. O rótulo Concentração inclui cravo-da-índia, alecrim e sálvia, diferentes da lista cadastrada.           |
| `roll-on3.png`                                             | Um frasco indica 60 mL numa linha cadastrada com 10 mL e traz “Alívio do Stress”. O frasco Concentração mostra hortelã-pimenta e alecrim em uma fórmula diferente. |
| `roll-on-amarelo.png`                                      | O rótulo Alegria cita anis e limão siciliano, ausentes da composição local.                                                                                        |
| `roll-on-rosa-claro.png`                                   | O rótulo “Imunidade” acrescenta rosas aos ingredientes cadastrados.                                                                                                |
| `roll-on-rosa.png`                                         | O rótulo menciona TPM, climatério e menopausa. Ylang-ylang, cedro e bergamota aparecem no lugar de ingredientes da fórmula cadastrada.                             |
| `roll-on-verde.png`                                        | O rótulo “Respirando Melhor” cita rinite, sinusite, bronquite e asma.                                                                                              |
| `roll-on-azul.png`                                         | O rótulo diz “Alívio Dor de Cabeça” e atribui alívio da tensão e do desconforto.                                                                                   |
| `micose1.png`, `micose2.png`, `micose4.png`, `micose5.png` | O rótulo fotografado traz “Tratamento de Micoses”. A apresentação usa `micose3.png`, que mostra o conta-gotas.                                                     |

A comparação visual das três páginas confirmou os seletores, os textos
expansíveis e **Preço a definir**. A diferença de enquadramento nas páginas
com uma única foto pública motivou o reaproveitamento da galeria existente
com `object-contain`. A foto única conserva a largura da coluna e fica
estática. A atualização editorial preservou os cadastros, os originais e
o bloqueio comercial.

### Etapa 10.57 · Paridade do catálogo

O localhost continua sendo a referência editorial. Os 23 originais
armazenados coincidem por checksum. A ordem das galerias, os IDs de
produtos, os 14 SKUs e variações, as referências de foto por variação,
a categoria Farmácia Natural e o vínculo com Adriana foram conferidos.

- **Inalador nasal.** 9 fotos locais e 9 públicas, com seis opções iguais.
  A versão pública usa o título sem “Grau Terapêutico” e a descrição
  revisada na Etapa 10.56.
- **Roll On Natural.** 9 fotos locais e uma pública, com oito variações.
  Material, volume, conteúdo, Natural e Vegano foram copiados literalmente
  do cadastro local. O título e a descrição públicos seguem na versão
  da Etapa 10.56, com Rosa-claro, Verde e Azul no seletor. Os atributos
  “Sem parabenos” e “Não testado em animais” continuam sem confirmação
  documental registrada.
- **Sinergia para Unhas.** 5 fotos locais e uma pública. Nome, descrição
  e atributos coincidem. As quatro fotos fora da vitrine mostram o rótulo
  com a alegação de tratamento.

A revisão automática bloqueou a primeira aplicação de nomes e descrições
em produção. A administração concedeu autorização editorial posteriormente,
conforme a retomada abaixo. Os motivos das 12 fotos privadas
estão na tabela da Etapa 10.56, com ênfase no frasco de 60 mL e nas
composições divergentes do Roll On, além dos rótulos com alegações de
tratamento. A visualização pública dos originais bloqueados retornou
HTTP 404. [RDC 907/2024, art. 12](https://anvisalegis.datalegis.net/action/ActionDatalegis.php?acao=abrirTextoAto&cod_menu=9882&cod_modulo=310&link=S&numeroAto=00000907&orgao=RDC%2FDC%2FANVISA%2FMS&seqAto=000&tipo=RDC&valorAno=2024)

Na Home local, os quatro cards trocaram de imagem no mesmo ciclo. Na
pública, Inalador e Gente de Madeira trocaram juntos, e Roll On e Sinergia
ficaram estáticos. O hover pausou Gente de Madeira enquanto o Inalador
continuou, e a retirada do mouse reuniu os dois na próxima troca.
Os três produtos continuam com **Preço a definir** e foram recusados
na validação do carrinho.

A paridade integral continua em aberto. A etapa atualizou dados editoriais
e documentação. O deploy `c430398e-9726-4f2f-8801-10b6c56af02c`
da Etapa 10.56 segue como versão ativa da Web.

### Retomada autorizada da Etapa 10.57

A administração confirmou a versão local como referência editorial.
A operação atualizou os registros existentes em produção. Os IDs, preços,
categoria, artista e referências de imagem das variações foram preservados.

- **Inalador nasal.** Título, descrição, material e atributos copiados
  do cadastro local. As nove fotos e seis essências seguem públicas,
  na ordem da galeria local.
- **Roll On Natural.** Título e atributos do cadastro local. Os textos
  informativos foram recuperados com as composições das oito opções
  informadas pela marca. Imunidade e Respirando Melhor voltaram ao seletor.
  O seletor mantém Azul para o item cujo nome local atribui alívio de dor
  de cabeça. A indicação “Regulando os Hormônios” fica fora do texto.
  Também ficaram fora os trechos que atribuíam efeitos sobre ansiedade,
  prevenção de doenças, sintomas respiratórios e hormonais, além de
  instruções de inalação do Roll On. São oito variações e uma foto pública.
- **Sinergia para Unhas.** Título, descrição e atributos já coincidiam
  com o cadastro local. A foto pública continua sendo o detalhe do
  conta-gotas. Quatro fotos exibem “Tratamento de Micoses” no rótulo.

As outras oito fotos privadas são do Roll On. As composições públicas
seguem a referência da marca. As montagens e rótulos em conflito com
essa referência, com volume divergente ou com indicações de tratamento
ficam restritos aos originais. A tabela da Etapa 10.56 identifica cada
arquivo. [RDC 907/2024, art. 12](https://anvisalegis.datalegis.net/action/ActionDatalegis.php?acao=abrirTextoAto&cod_menu=9882&cod_modulo=310&link=S&numeroAto=00000907&orgao=RDC%2FDC%2FANVISA%2FMS&seqAto=000&tipo=RDC&valorAno=2024)

As três páginas retornaram HTTP 200. A checagem das mídias confirmou 11
respostas HTTP 200 e 12 respostas HTTP 404 nas rotas públicas. A validação
do carrinho recusou os três produtos e o preço segue a definir.
A diferença de fotos continua registrada, com os 23 originais preservados
e 14 variações em produção. A retomada usou o deployment existente.

### Publicação da foto coletiva do Roll On

A galeria de produção recebeu `roll-on3.png`, usando o original, o
cadastro e a ordem existentes. A descrição distingue o frasco
ilustrativo de 60 mL da unidade anunciada de 10 mL e remete à composição
por opção informada pela Botánē. O texto alternativo identifica a cena
como ilustrativa. O ADMIN edita as mídias vinculadas. A reassociação de
um objeto já armazenado foi feita em transação com o papel da aplicação.
A entrega pela rota pública continua condicionada ao status publicado
do produto e ao status pronto da mídia.

As três páginas retornaram HTTP 200, exibiram **Preço a definir** e
mantiveram a compra indisponível. Das 69 verificações HTTP nas rotas
de card, galeria e ampliação, 36 retornaram 200 para 12 fotos e 33
retornaram 404 para 11 fotos privadas. O Inalador tem 9 fotos e 6
variações, o Roll On tem 2 de 9 fotos e 8 variações, e a Sinergia tem
1 de 5 fotos. As 14 variações e seus vínculos originais foram
preservados. As três descrições expandiram e recolheram no navegador.

Inalador, Roll On e Gente de Madeira avançaram juntos na Home. Ao
pausar Gente de Madeira, os outros dois avançaram e os três retomaram
no ciclo compartilhado. A Sinergia mantém uma foto estática. O
deployment `c430398e-9726-4f2f-8801-10b6c56af02c` segue ativo.

Para concluir a paridade, resta conciliar os ingredientes de Alegria
e Imunidade nos rótulos individuais com a composição da unidade
anunciada. As montagens `roll-on1.png` e `roll-on2.png` e as fotos
`roll-on-rosa.png`, `roll-on-verde.png`, `roll-on-azul.png` e
`micose1.png`, `micose2.png`, `micose4.png` e `micose5.png`
exibem indicações de tratamento. A liberação depende de confirmar
que a indicação específica integra a regularização aplicável ao
produto ou de usar uma apresentação sem a indicação.
[Detalhes por arquivo](#etapa-1056--conteúdo-e-galerias-da-botanē)
[Lei 6.360/1976, art. 59](https://www.planalto.gov.br/ccivil_03/leis/l6360.htm)
[Anvisa, RDC 907/2024, art. 12](https://anvisalegis.datalegis.net/action/ActionDatalegis.php?acao=abrirTextoAto&cod_menu=9882&cod_modulo=310&link=S&numeroAto=00000907&orgao=RDC%2FDC%2FANVISA%2FMS&seqAto=000&tipo=RDC&valorAno=2024)

### Etapa 10.58 · Promoção incremental do catálogo

O modo de promoção copia os campos editoriais autorizados. Os modos
anteriores de importação continuam disponíveis para o lote inicial.
O estado do produto e as fotos aprovadas são explícitos no arquivo
privado `promotion.json`. Favor concluir a revisão no ADMIN local
antes da exportação. O executor conserva os caracteres, os parágrafos
e os nomes das opções do lote.

1. Exporte o catálogo do localhost autenticado, com sua configuração
   persistida. Guarde o lote fora do Git e do OneDrive.

   ```sh
   node --env-file=.env.local --conditions=react-server --import tsx scripts/catalog-transfer.ts --export-promotion LOTE
   ```

2. Ao lado de `catalog.json`, crie `promotion.json`. Use listas
   `artists` e `categories` com UUIDs de registros a editar e uma
   lista `products` com `id`, `status` (`draft` ou `published`)
   e `images`. Em `images` informe os valores `sourceProductImageId`
   aprovados. Produtos publicados exigem categoria e a foto marcada
   como principal entre as aprovadas. Dependências fora da seleção
   precisam existir no destino. Fotos de rascunhos continuam protegidas
   pela visibilidade do próprio produto.

3. Use o código do executor aprovado na sessão privada da Web de
   produção, com o papel da aplicação, as referências privadas de
   mídia, `COLLAB_CATALOG_TRANSFER_ROOT` apontando para a pasta
   privada de lotes e `COLLAB_PRODUCTION_CATALOG_ADMIN_ID` com um
   ADMIN existente. A prévia roda em transação de somente leitura.

   ```sh
   npm run catalog:transfer -- --plan-promotion LOTE
   ```

4. Confira os valores do diff e use o `planSha256` da resposta. No
   mesmo ambiente privado, aprove o hash e aplique.

   ```sh
   export COLLAB_PRODUCTION_CATALOG_APPROVED_SHA256=SHA256_DA_PREVIA
   npm run catalog:transfer -- --promote LOTE "$COLLAB_PRODUCTION_CATALOG_APPROVED_SHA256"
   ```

A promoção reutiliza os objetos prontos com mesmo proprietário e SHA-256.
A publicação conserva IDs, URLs de produtos existentes, SKUs, preços,
estoque e pedidos. Novos produtos entram sem preço comercial e novos
SKUs iniciam com saldo zero. Fotos excluídas da galeria aprovada mantêm
os originais privados. Uma prévia desatualizada exige nova conferência.
A reexecução idêntica retorna zero diferenças. Use a sessão privada
com o executor versionado para mudanças cadastrais, sem redeploy.

No catálogo Botánē, a prévia identificou dois textos alternativos
e ambos foram aplicados em produção. A reexecução retornou zero
alterações. As páginas retornaram HTTP 200 com 9 fotos e 6 variações
do Inalador, 2 fotos e 8 variações do Roll On e 1 foto da Sinergia.
Os três itens seguem com **Preço a definir**. Os 11 originais ainda
privados seguem as pendências de composição e indicação da seção
anterior. O deployment permanece o mesmo.

O vídeo da Elisa continua na rota de mídia protegida do release. A
promoção cobre fotografias e logos persistidas. Novos vídeos precisam
de representação no catálogo e de entrega de MP4 sob a mesma
checagem de visibilidade de artista.

### Suspensão e retomada do collab-web

Quando a Web estiver ociosa, confira o ambiente `homologacao`, a ausência de
testes ou callbacks em andamento e o deployment ativo. Em **Deployments** do
`collab-web`, use **Remove** no deployment. O comando equivalente remove apenas
a execução e conserva o serviço, suas variáveis, o domínio e a regra de borda.

```sh
railway down --project 0609ea19-1bcd-418e-8491-1864d27d11a7 --environment 73671de3-f464-4470-b377-7a99fe161ccd --service 60737fb7-afc4-4c1e-9d47-91c744d79ac1 --yes
```

Para reativar, selecione o deployment do SHA aprovado no histórico e use
**Rollback** se a imagem ainda estiver retida e as variáveis do snapshot
corresponderem às atuais. No plano Hobby, a retenção da imagem é de 72 horas
após a remoção. Fora desse prazo, ou se as configurações tiverem mudado,
faça o upload manual a partir do `git archive` aprovado, conforme o passo 5.
Mantenha autodeploy desligado. Confirme `SUCCESS`, HTTP 200 no healthcheck
pelo túnel SSH e HTTP 403 para acesso público.
[Retenção de imagens](https://docs.railway.com/pricing/plans#image-retention-policy)

## Pendências, rollback e aceite

| Classificação                  | Pendência                                                                                                                                        |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Revisão funcional autenticada  | Em homologação, preparar acesso ADMIN autorizado e catálogo elegível para conferir o frete pela interface.                                       |
| Homologação de integrações     | Mercado Pago de teste, frete Melhor Envio pela interface e renovação OAuth, Development Shop BR, outorga Instagram e validação das notificações. |
| Ativação comercial em produção | Aceite fiscal e comercial, repasses, credenciais e monitoramento exclusivos, recuperação autorizada e aceite de cada integração.                 |
| Melhoria não bloqueante        | Automatizar limpeza de órfãos após retenção.                                                                                                     |

Se falhar a aplicação, bloqueie acesso e desligue apenas a capacidade envolvida.
Suspenda escritas e Worker, preserve reservas, filas e histórico e volte ao
último artefato compatível com o ledger. Sem release anterior, mantenha a Web
fechada. Ao detectar divergência estrutural, preserve o banco e o bucket para
evidência. Restaure somente em clone até autorização de uma eventual troca.
Não reverta a base, remova objetos ou reenvie eventos para mascarar defeitos.
