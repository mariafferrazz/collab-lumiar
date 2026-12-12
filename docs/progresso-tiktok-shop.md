# TikTok Shop Brasil — progresso da integração

## Etapa 10.25 · Release oficial de homologação

- [x] Staging legado vazio verificado e removido. A Railway retornou somente
      `development`, `homologacao` e `production`, com inventários preservados.
- [x] Candidato selecionado no worktree da branch `release/railway-homologacao`.
      Mantidos à parte Instagram, conteúdo e mídias em desenvolvimento.
- [x] Candidato reproduzido com build `persisted-railway` e provas isoladas de
      mídia e ADMIN, sem credenciais comerciais. As 23 migrações permaneceram
      intactas e a configuração da Web foi conferida em leitura.
- [ ] Aprovar e publicar o SHA da branch, validar o bucket existente e
      publicar `collab-web`. Em seguida, autorizar a execução do provisionador
      ADMIN na nova instância e validar login, logout e controle de papéis.
- [ ] Homologar cada integração em sua janela, mantendo as oito flags TikTok
      desligadas inicialmente. Iniciar o Worker somente com fila autorizada.
      [Evidências e procedimento da janela](homologacao-railway.md)

## Etapa 10.24 · Consolidação do release

- [x] Arquitetura operacional registrada com `development`, `homologacao` e
      `production`. Nesta etapa, o staging legado ainda estava cadastrado.
- [x] Evidência fornecida de backup, restauração e aplicação das 23 migrações
      registrada. Não há nova migração nem reaplicação prevista.
- [x] Provisionador do primeiro ADMIN reforçado e validado em PostgreSQL
      descartável com TLS. O e-mail pode ser o mesmo, com credencial própria.
- [x] Web, Worker, S3, variáveis e isolamento comercial revisados no
      [roteiro consolidado](homologacao-railway.md).
- [ ] Após autorizações específicas, selecionar e publicar o commit, validar
      o bucket existente, publicar a Web, provisionar ADMIN e executar smoke
      tests. Manter as oito flags TikTok desligadas até a fase correspondente.

## Etapa concluída

Mapeamento de extensões em 07/12/2026, por leitura dirigida do repositório e
da documentação oficial do TikTok Shop. A autenticação do site usa Better Auth
com Drizzle. O checkout público do site segue desativado, embora já exista
backend do Mercado Pago. A etapa foi exclusivamente documental.

## Decisões vigentes

- O PostgreSQL é a fonte central de catálogo, SKUs, estoque, pedidos e
  financeiro. A COLLAB opera os dois canais pelo ADMIN existente.
- Mercado Pago e Melhor Envio seguem nos fluxos do site. Pedidos TikTok usam
  pagamento, repasse e logística autorizados pelo marketplace.
- Aplique acréscimo de 60% ao preço-base TikTok, com frete separado. Proteja
  os 60% do artista e divida os encargos igualmente entre as duas parcelas
  de 20%. Mantenha
  snapshots legados e encaminhe divergências para revisão. [Regra financeira](financial-model.md#regra-vigente-para-novos-pedidos)

## Pontos de extensão

| Área                    | Estrutura reutilizável                                                                                                                                                                                                                             | Alteração necessária                                                                                                                                                                                                                                                                                                                                       |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Catálogo, SKUs e preço  | [Produtos e categorias](../src/db/schema/catalog.ts), [variações com SKU único](../src/db/schema/inventory.ts), [mídias](../src/db/schema/media.ts) e [serviço do ADMIN](../src/lib/server/admin/catalog.ts).                                      | Vincular loja, anúncio, produto, SKU e categorias externas aos registros locais. Validar atributos e mídias exigidos pela categoria, manter preço por canal conforme a regra financeira e separar publicação no TikTok do status da vitrine.                                                                                                               |
| Estoque                 | `availableQuantity`, [reserva e liberação transacionais](../src/lib/orders/repository.ts) e [edição administrativa com controle de concorrência](../src/lib/admin/catalog-repository.ts).                                                          | Mapear SKU e armazém. Registrar cada reserva, baixa ou devolução uma vez, junto com a atualização do saldo. Enfileirar a propagação do saldo disponível e reconciliar snapshots do marketplace sem aplicar duas vezes o efeito de uma venda ou cancelamento.                                                                                               |
| Pedidos                 | [Pedidos, itens, snapshots e histórico](../src/db/schema/orders.ts), [serviço de pedidos](../src/lib/server/orders.ts) e consultas do ADMIN.                                                                                                       | Criar uma entrada de importação por canal, loja e ID externo, com status e itens rastreáveis. O fluxo atual exige usuário local e endereço próprio na preparação do pedido. Modelar a identidade do comprador externo sem criar uma conta fictícia nem atribuir o pedido a um cliente local por coincidência de dados.                                     |
| Pagamentos e financeiro | [Snapshots, eventos e repasses](../src/db/schema/financial-operations.ts) e [operações de conciliação](../src/lib/financial/operations.ts).                                                                                                        | Adaptar dados verificados do TikTok para o financeiro, separando confirmação, liquidação, taxas, frete, estornos e ajustes. `confirmOrderPayment`, as tabelas de tentativas/webhooks e a entrada financeira atual estão acopladas ao Mercado Pago. Preservar esse fluxo e definir uma entrada por canal, com unicidade de referências externas por origem. |
| Logística               | [Perfis com dimensões e peso](../src/db/schema/logistics.ts), [serviço de frete do site](../src/lib/server/shipping.ts) e [estrutura fiscal](../src/db/schema/fiscal.ts).                                                                          | Reutilizar os dados do produto. Mapear armazéns, pacotes, etiquetas, rastreio, prazos e nota fiscal conforme o modo de envio habilitado no Seller Center. O upload da nota ao marketplace é uma etapa distinta da emissão.                                                                                                                                 |
| Filas e notificações    | [Outbox de notificações](../src/db/schema/notifications.ts), [claim com `SKIP LOCKED` e reconciliação](../src/lib/notifications/repository.ts) e [política de retentativas](../src/lib/notifications/processor.ts).                                | Reutilizar os padrões de processamento e auditoria. A fila atual é de notificações ligadas a pedidos. Reservar persistência própria para entrada de webhooks e trabalho de sincronização, com deduplicação, cursor de reconciliação e reprocessamento controlado. Disparar notificações só após a transição confirmada.                                    |
| Dashboard               | [Layout protegido](../src/app/admin/layout.tsx) e telas de [produtos](../src/app/admin/produtos), [estoque](../src/app/admin/estoque/page.tsx), [pedidos](../src/app/admin/pedidos/page.tsx) e [financeiro](../src/app/admin/financeiro/page.tsx). | Exibir origem por canal, vínculo e status de sincronização, divergências e última execução. Aplicar autorização ADMIN também nas ações de conexão, publicação e reprocessamento. Ajustar os indicadores para distinguir vendas, valores liquidados e pendências.                                                                                           |

## Dependências externas

- Conta Seller Center Brasil e app no Partner Center com o tipo e as permissões
  aprovadas para a operação da COLLAB. Confirmar capacidades por loja em
  catálogo, estoque, pedidos, logística e financeiro. Usar Development Shop BR
  e contas de teste dedicadas. O tipo de conta de teste escolhido afeta o
  acesso a extratos e liquidações. [App e permissões](https://partner.tiktokshop.com/docv2/page/64f198e74830a5028854bf8f) · [Development Shops](https://partner.tiktokshop.com/docv2/page/64f199a2dc7f3e028d383538)
- Autorização do vendedor, chave e segredo do app, tokens renováveis e
  identificação da loja autorizada. Guardar segredos no servidor, assinar
  chamadas e usar somente os contratos e escopos oficiais aplicáveis.
  [Lojas autorizadas](https://partner.tiktokshop.com/docv2/page/6507ead7b99d5302be949ba9) · [Parâmetros e assinatura](https://partner.tiktokshop.com/docv2/page/common-parameters)
- Host HTTPS de homologação para retorno da autorização e webhooks assinados,
  PostgreSQL isolado e execução do worker com consultas periódicas de
  reconciliação. A fonte persistida atual tem uma guarda de loopback que deve
  ser preservada ao desenhar um modo de homologação. [Homologação COLLAB](homologacao-railway.md#sequência-operacional-autorizável) · [Webhooks TikTok](https://partner.tiktokshop.com/docv2/page/64f1997e93f5dc028e357341)
- Confirmar armazéns, modo de envio, emissão e envio de nota fiscal aplicáveis
  à loja BR. Para conciliação, confirmar acesso a extratos de liquidação por
  pedido. Valores ainda em aberto são estimativas. [Fluxo BR](https://partner.tiktokshop.com/docv2/page/br-market-updated-api-workflow-to-support-order-invoice-and-warehouse) · [Extrato por pedido](https://partner.tiktokshop.com/docv2/page/get-transactions-by-order) · [Valores em aberto](https://partner.tiktokshop.com/docv2/page/get-unsettled-transactions)

## Riscos técnicos

- **Venda acima do saldo** se os canais venderem antes de receber a
  atualização. Definir quando reservar e devolver, tratar estoques bloqueados
  pelo TikTok e conciliar por SKU e armazém. [Pedidos](https://partner.tiktokshop.com/docv2/page/order-api-overview) · [Atualização de estoque](https://partner.tiktokshop.com/docv2/page/update-inventory)
- **Efeitos duplicados ou fora de ordem** com entregas repetidas, eventos
  atrasados ou timeout após sucesso remoto. Deduplicar por loja e evento,
  conferir o estado oficial e reconciliar antes de repetir uma escrita ambígua.
- **Divergência financeira** se descontos, comissões, frete, retenções e
  reembolsos forem tratados como valores equivalentes aos do site. Separar
  valores estimados dos liquidados, manter os snapshots e bloquear repasses
  quando faltar evidência.
- **Pedido sem vínculo ou envio bloqueado** por SKU desconhecido, endereço
  incompleto, NF pendente, status incompatível ou prazo de despacho vencendo.
  Sinalizar o caso no ADMIN e impedir que a falha produza baixa ou repasse
  parcial. Minimizar dados pessoais em filas, logs e telas.
- **Limites e dependências do marketplace** incluem aprovação da listagem,
  permissões indisponíveis, token revogado e limites de chamadas. Prever fila
  com retentativas limitadas e sinalização operacional.

## Contratos oficiais confirmados — 07/12/2026

Recorte para vendedor local no Brasil. A referência pública confirma o
contrato, mas a disponibilidade efetiva de cada permissão depende da categoria,
do mercado e da aprovação do app em **Manage API**. Para a Open API, a base
documentada é `https://open-api.tiktokglobalshop.com`. As versões abaixo são
por operação, e a coluna de escopo indica a permissão aplicável ao fluxo de
vendedor. [Permissões e aplicabilidade](https://partner.tiktokshop.com/docv2/page/65b351ac03c3ad02e475933c)

### Autorização, tokens e assinatura

| Operação                    | Endpoint e versão                                                | Escopo ou condição                                                                                                                                                                                                                                                                                                                                       |
| --------------------------- | ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Autorizar vendedor BR       | `GET https://services.tiktokshop.com/open/authorize` (fluxo ROW) | Usar `service_id` do link do Partner Center. O retorno usa `code`. O guia recomenda acrescentar e validar um `state` de uso único. [Autorização](https://partner.tiktokshop.com/docv2/page/authorization-overview-202407)                                                                                                                                |
| Emitir tokens               | `GET https://auth.tiktok-shops.com/api/v2/token/get` (`v2`)      | Servidor envia `app_key`, `app_secret`, `auth_code` e `grant_type=authorized_code`. Para Seller, `user_type=0`. [Emissão](https://partner.tiktokshop.com/docv2/page/678e3a3292b0f40314a92d75)                                                                                                                                                            |
| Renovar tokens              | `GET https://auth.tiktok-shops.com/api/v2/token/refresh` (`v2`)  | Usa `app_key`, `app_secret`, `refresh_token` e `grant_type=refresh_token`. Os campos `access_token_expire_in` e `refresh_token_expire_in` são timestamps Unix. O access token tem 7 dias por padrão. A validade do refresh token acompanha a autorização concedida. [Renovação](https://partner.tiktokshop.com/docv2/page/authorization-overview-202407) |
| Descobrir lojas autorizadas | `GET /authorization/202309/shops`                                | `seller.authorization.info`. A resposta fornece o identificador e o `cipher` da loja para as APIs que exigem `shop_cipher`. [Lojas autorizadas](https://partner.tiktokshop.com/docv2/page/get-authorized-shops-202309)                                                                                                                                   |

- **Assinatura da Open API.** Enviar `app_key`, `timestamp` Unix em segundos
  e `sign` na query. Para calcular `sign`, ordenar os parâmetros por chave,
  excluir `sign` e `access_token` e concatenar chave e valor. Prefixar o
  caminho da API, anexar o corpo exato quando houver e o tipo não for
  `multipart/form-data`, envolver a sequência com `app_secret` nas duas
  pontas e aplicar HMAC-SHA256 com esse segredo, em hexadecimal. Nas APIs de
  `202309` em diante, o token vai no header `x-tts-access-token`. Enviar
  `shop_cipher` somente nos contratos que o solicitam. [Assinatura](https://partner.tiktokshop.com/docv2/page/sign-your-api-request) · [Parâmetros comuns](https://partner.tiktokshop.com/docv2/page/common-parameters)

### Catálogo, preço e estoque

| Operação               | Endpoint e versão                                             | Escopo                 | Limitação relevante                                                                                                                                                                                                                                                             |
| ---------------------- | ------------------------------------------------------------- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Categorias             | `GET /product/202309/categories`                              | `seller.product.basic` | Categorias disponíveis para a loja podem mudar. [Referência](https://partner.tiktokshop.com/docv2/page/get-categories-202309)                                                                                                                                                   |
| Atributos de categoria | `GET /product/202309/categories/{category_id}/attributes`     | `seller.product.basic` | Categoria folha. Distingue atributos de produto e de variação, incluindo obrigatoriedade. [Referência](https://partner.tiktokshop.com/docv2/page/get-category-attributes-202309)                                                                                                |
| Regras de categoria    | `GET /product/202309/categories/{category_id}/rules`          | `seller.product.basic` | Categoria folha. Pode exigir certificações, dimensões e outros dados. [Referência](https://partner.tiktokshop.com/docv2/page/get-category-rules-202309)                                                                                                                         |
| Enviar imagem          | `POST /product/202309/images/upload`                          | `seller.product.basic` | O anúncio usa imagens hospedadas pelo TikTok, identificadas pelo `data.uri` retornado. [Referência](https://partner.tiktokshop.com/docv2/page/upload-product-image-202309)                                                                                                      |
| Criar produto          | `POST /product/202309/products`                               | `seller.product.write` | Até 300 SKUs por produto no BR. `save_mode` aceita `AS_DRAFT` e `LISTING`, com `LISTING` como padrão. [Referência](https://partner.tiktokshop.com/docv2/page/create-product-202309)                                                                                             |
| Editar produto         | `PUT /product/202509/products/{product_id}`                   | `seller.product.write` | Loja ativa com KYC. Edição completa pode sobrescrever campos com valores vazios. Conteúdo revisado pode passar por nova auditoria. [Referência](https://partner.tiktokshop.com/docv2/page/edit-product-202509)                                                                  |
| Consultar produto      | `GET /product/202309/products/{product_id}`                   | `seller.product.basic` | Detalhe por ID, inclusive em `FREEZE` e `DELETED`. [Referência](https://partner.tiktokshop.com/docv2/page/get-product-202309)                                                                                                                                                   |
| Buscar produtos        | `POST /product/202502/products/search`                        | `seller.product.basic` | A busca retorna propriedades resumidas. Usar o detalhe quando precisar do registro completo. [Referência](https://partner.tiktokshop.com/docv2/page/search-products-202502)                                                                                                     |
| Atualizar preço        | `POST /product/202309/products/{product_id}/prices/update`    | `seller.product.write` | Produto em `ACTIVATE` e fora de promoção em andamento. [Referência](https://partner.tiktokshop.com/docv2/page/update-price-202309)                                                                                                                                              |
| Consultar estoque      | `POST /product/202309/inventory/search`                       | `seller.product.basic` | Se ambos forem enviados, `sku_ids` tem precedência sobre `product_ids`. [Referência](https://partner.tiktokshop.com/docv2/page/inventory-search-202309)                                                                                                                         |
| Atualizar estoque      | `POST /product/202309/products/{product_id}/inventory/update` | `seller.product.write` | Atualização por SKU e armazém. `FULL` substitui os vínculos de armazém do SKU. A referência indica `INCREMENTAL` para sincronização e exclui armazéns Fulfilled by TikTok (FBT) da atualização. [Referência](https://partner.tiktokshop.com/docv2/page/update-inventory-202309) |

### Pedidos e webhooks

| Operação              | Endpoint e versão                  | Escopo                      | Limitação relevante                                                                                                                                                     |
| --------------------- | ---------------------------------- | --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Listar pedidos        | `POST /order/202309/orders/search` | `seller.order.info`         | Busca paginada de 1 a 100 pedidos por página. [Referência](https://partner.tiktokshop.com/docv2/page/get-order-list-202309)                                             |
| Detalhar pedidos      | `GET /order/202507/orders`         | `seller.order.info`         | Até 50 IDs por chamada. Endereço de envio é retornado quando disponível. [Referência](https://partner.tiktokshop.com/docv2/page/get-order-detail-202507)                |
| Listar assinaturas    | `GET /event/202309/webhooks`       | `seller.authorization.info` | Consulta os tópicos e destinos habilitados para a loja. [Referência](https://partner.tiktokshop.com/docv2/page/get-shop-webhooks-202309)                                |
| Configurar assinatura | `PUT /event/202309/webhooks`       | `seller.authorization.info` | Configura um destino HTTPS por tópico da loja. O corpo usa `address` e `event_type`. [Referência](https://partner.tiktokshop.com/docv2/page/update-shop-webhook-202309) |
| Remover assinatura    | `DELETE /event/202309/webhooks`    | `seller.authorization.info` | Remove o destino do tópico informado. [Referência](https://partner.tiktokshop.com/docv2/page/delete-webhook-for-an-event-202309)                                        |

- **Entrega.** O TikTok envia `POST` para o destino HTTPS cadastrado.
  `Authorization` contém o HMAC-SHA256 hexadecimal em minúsculas de
  `app_key + corpo bruto`, com `app_secret` como chave. Verificar antes de
  interpretar JSON, por comparação em tempo constante. O `event_type` da
  assinatura e o `type` numérico no payload são campos distintos. A
  documentação recomenda conciliar por consulta periódica porque pode haver
  atraso, indisponibilidade ou redelivery. [Webhooks](https://partner.tiktokshop.com/docv2/page/64f1997e93f5dc028e357341)
- **Tópicos confirmados.** `ORDER_STATUS_CHANGE`, `PRODUCT_STATUS_CHANGE`,
  `SELLER_DEAUTHORIZATION`, `UPCOMING_AUTHORIZATION_EXPIRATION` e
  `INVOICE_STATUS_CHANGE`. O evento documentado **Inventory Changed by Shop**
  tem `type: 71`, aplica-se a todos os mercados e distingue snapshot de
  estoque de variação de quantidade. [Tópicos](https://partner.tiktokshop.com/docv2/page/update-shop-webhook-202309) · [Evento de estoque](https://partner.tiktokshop.com/docv2/page/nn6csp5o)

### Logística

| Operação                    | Endpoint e versão                                                   | Escopo                                  | Limitação relevante                                                                                                                                                                                                                                                                                                                              |
| --------------------------- | ------------------------------------------------------------------- | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Listar armazéns             | `GET /logistics/202309/warehouses`                                  | `seller.logistics`                      | Retorna armazéns associados ao vendedor, modalidade e situação. [Referência](https://partner.tiktokshop.com/docv2/page/get-warehouse-list-202309)                                                                                                                                                                                                |
| Consultar coleta e postagem | `GET /fulfillment/202309/packages/{package_id}/handover_time_slots` | Acesso a validar na Development Shop BR | Usa as opções e janelas efetivamente disponíveis para o pacote no TikTok Shipping. [Referência](https://partner.tiktokshop.com/docv2/page/get-package-handover-time-slots-202309)                                                                                                                                                                |
| Despachar pacote            | `POST /fulfillment/202309/packages/{package_id}/ship`               | `seller.fulfillment.basic`              | O comportamento depende de TikTok Shipping ou Seller Shipping. Neste último, o vendedor informa rastreio e transportadora. [Referência](https://partner.tiktokshop.com/docv2/page/ship-package-202309)                                                                                                                                           |
| Obter etiqueta/documento    | `GET /fulfillment/202309/packages/{package_id}/shipping_documents`  | `seller.fulfillment.basic`              | Para TikTok Shipping, após organizar o despacho. A etiqueta BR usa A6. [Referência](https://partner.tiktokshop.com/docv2/page/get-package-shipping-document-202309)                                                                                                                                                                              |
| Consultar rastreio          | `GET /fulfillment/202309/orders/{order_id}/tracking`                | `seller.logistics`                      | Consulta por ID do pedido. [Referência](https://partner.tiktokshop.com/docv2/page/get-order-tracking-202309)                                                                                                                                                                                                                                     |
| Enviar nota fiscal          | `POST /fulfillment/202502/invoice/upload`                           | `seller.fulfillment.basic`              | Exclusivo para vendedores locais BR. Verificar `need_upload_invoice` no pedido e o resultado do envio antes de avançar quando exigido. [Endpoint](https://partner.tiktokshop.com/docv2/page/upload-invoice-202502) · [Fluxo BR](https://partner.tiktokshop.com/docv2/page/br-market-updated-api-workflow-to-support-order-invoice-and-warehouse) |

**Limite de mercado.** A referência de **Get Eligible Shipping Services** lista
EUA e Japão. O contrato fica fora da matriz BR. [Mercados suportados](https://partner.tiktokshop.com/docv2/page/get-eligible-shipping-services-202309)

### Financeiro

| Operação                      | Endpoint e versão                                                      | Escopo                | Limitação relevante                                                                                                                                                  |
| ----------------------------- | ---------------------------------------------------------------------- | --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Listar extratos               | `GET /finance/202309/statements`                                       | `seller.finance.info` | Permite distinguir extratos pelo status de pagamento. Dados após 01/07/2023. [Referência](https://partner.tiktokshop.com/docv2/page/get-statements-202309)           |
| Detalhar extrato              | `GET /finance/202501/statements/{statement_id}/statement_transactions` | `seller.finance.info` | Inclui transações, ajustes e reservas. [Referência](https://partner.tiktokshop.com/docv2/page/get-transactions-by-statement-202501)                                  |
| Detalhar transações de pedido | `GET /finance/202501/orders/{order_id}/statement_transactions`         | `seller.finance.info` | Detalhe por SKU, incluindo taxas, comissões, frete, tributos e reembolsos. [Referência](https://partner.tiktokshop.com/docv2/page/get-transactions-by-order-202501)  |
| Consultar valores em aberto   | `GET /finance/202507/orders/unsettled`                                 | `seller.finance.info` | Valores estimados e sujeitos a alteração. Usar o extrato para a liquidação final. [Referência](https://partner.tiktokshop.com/docv2/page/get-unsettled-transactions) |

## Schema multicanal

A [migração 0011](../drizzle/0011_collab_sales_channels.sql) cadastra os canais
Site COLLAB e TikTok Shop. As conexões identificam a loja por canal e ambiente.
Os vínculos por conexão usam o catálogo, as variações e os pedidos existentes.
O schema registra o ID externo de um pedido antes do vínculo com o pedido local
e guarda cursores e marcos de sincronização para catálogo, estoque e pedidos.

O teste direcionado em PostgreSQL 18.7 descartável validou a aplicação em
banco vazio, a atualização a partir da 0010 com dados legados, a reexecução
via ledger, a deduplicação concorrente e as chaves estrangeiras. O manifesto
e os checksums passaram nos testes. Nenhuma migração foi aplicada em produção.

## Cliente da API

O [cliente server-only](../src/lib/server/tiktok-shop/client.ts) usa as
operações e versões confirmadas nesta auditoria. O exemplo de ambiente
mantém `TIKTOK_SHOP_ENABLED=false`. O app usa `TIKTOK_SHOP_APP_KEY`,
`TIKTOK_SHOP_APP_SECRET` e `TIKTOK_SHOP_SERVICE_ID`.

O transporte tem timeout de 10 segundos por tentativa e espaçamento local
de 200 ms entre requisições. Leituras têm até três tentativas para falhas
transitórias e respeitam `Retry-After`. Escritas, emissão e renovação de tokens
têm uma tentativa por chamada. O limite local é por processo. Os 12 cenários
direcionados passaram com respostas simuladas, incluindo o transporte HTTPS
usado para manter a query fora do rastreamento do fetch do Next.js.

## Autorização da loja

O ADMIN conecta, reconecta e consulta a loja em `/admin/tiktok-shop`. O
callback `GET /api/tiktok-shop/callback` consome o hash de um `state` de uso
único, válido por dez minutos e vinculado à sessão ADMIN, ao ambiente e
à loja configurada. A troca do código e a verificação da loja brasileira
ocorrem no servidor. A [migração 0012](../drizzle/0012_collab_tiktok_shop_authorization.sql)
guarda os tokens e o `shop_cipher` com AES-256-GCM por conexão. O dashboard
recebe somente os dados de status.

O botão **Consultar status** confirma a autorização no TikTok e renova
o token próximo da expiração quando necessário. Uma reserva persistente
coordena a renovação entre instâncias. Uma renovação de resultado incerto
exige nova autorização se não foi possível gravar o token renovado.

### Configuração para homologar

1. Use uma Development Shop brasileira e confirme `seller.authorization.info`
   em **Manage API** para o app da COLLAB. Use as credenciais e o `service_id`
   do link oficial do vendedor. [Autorização](https://partner.tiktokshop.com/docv2/page/authorization-overview-202407) · [Lojas autorizadas](https://partner.tiktokshop.com/docv2/page/6507ead7b99d5302be949ba9)
2. Cadastre `https://<host-do-admin>/api/tiktok-shop/callback` como **Redirect
   URL** no Partner Center. Configure a mesma URL em `TIKTOK_SHOP_REDIRECT_URI`
   e use a origem de `BETTER_AUTH_URL`. Preserve o mesmo navegador e sessão
   ADMIN durante o consentimento e exclua os parâmetros do callback dos logs
   de acesso do proxy.
3. Configure `TIKTOK_SHOP_ENVIRONMENT=sandbox` e `TIKTOK_SHOP_SHOP_ID` com o
   ID exato da Development Shop. Guarde `TIKTOK_SHOP_CREDENTIALS_KEY` nos
   segredos do servidor com 32 bytes aleatórios em Base64, usando a mesma
   chave nas instâncias do ambiente. Use uma chave independente em cada
   ambiente.
4. Com a migração disponível em homologação, habilite a flag nesse ambiente,
   use **Conectar loja** e depois **Consultar status**.

O teste dirigido `npm run test:integration:db -- --sales-channels` usa
PostgreSQL descartável e respostas identificadas como `[MOCK]`. A
homologação com uma loja real segue pendente.

## Webhooks e fila

O endpoint `POST /api/webhooks/tiktok-shop` valida o HMAC do corpo bruto no
header `Authorization`. O `200` confirma o registro durável de uma entrega,
inclusive duplicatas já registradas. A [migração 0013](../drizzle/0013_collab_tiktok_shop_webhooks.sql)
deduplica pelo ambiente, loja e identificador da entrega. A caixa de entrada
persiste metadados, identificadores e hash do corpo. Os dados pessoais do
payload são descartados.

O worker existente executa a fila em `npm run notifications:process -- --tiktok-shop`.
Há até cinco tentativas com espera progressiva e recuperação de execuções
interrompidas após 15 minutos. O resultado e os efeitos de cada evento são
gravados na mesma transação.

- Pedidos guardam o identificador externo e o timestamp mais recente do
  webhook para a fila de importação. Catálogo e estoque marcam uma solicitação no estado de sincronização
  existente. O worker de estoque usa o sinal para consultar o saldo oficial.
  Esses sinais preservam os cursores, o saldo local e a outbox comercial.
  [Pedidos](https://partner.tiktokshop.com/docv2/page/1-order-status-change) · [Catálogo](https://partner.tiktokshop.com/docv2/page/5-product-status-change) · [Categorias](https://partner.tiktokshop.com/docv2/page/18-product-category-change) · [Estoque](https://partner.tiktokshop.com/docv2/page/nn6csp5o)
- A revogação atual encerra a conexão e limpa os tokens locais. Uma revogação
  anterior ao último consentimento é registrada como obsoleta. Tópicos e
  lojas sem tratamento ficam registrados para diagnóstico. [Revogação](https://partner.tiktokshop.com/docv2/page/6-seller-deauthorization)

Em homologação, cadastre `https://<host-do-admin>/api/webhooks/tiktok-shop`
para os tópicos acima disponíveis no Partner Center e execute o modo
`--tiktok-shop` no worker periodicamente. A flag continua desligada por
padrão. Os testes usam eventos assinados com chaves `[MOCK]` e PostgreSQL
descartável. [Configuração de webhooks](https://partner.tiktokshop.com/docv2/page/64f1997e93f5dc028e357341)

## Catálogo e anúncios

Em **Admin → Produtos → TikTok Shop**, selecione uma categoria final retornada
para a loja, configure os atributos do produto e de cada variação e salve a
prévia. A [migração 0014](../drizzle/0014_collab_tiktok_shop_catalog.sql) guarda
essa configuração por produto e conexão. O vínculo de um anúncio existente
confere os SKUs da loja e permite selecionar o SKU externo quando o código
do vendedor diverge. Os registros de produtos, artistas e estoque continuam
no catálogo atual. [Categorias](https://partner.tiktokshop.com/docv2/page/get-categories-202309) · [Atributos](https://partner.tiktokshop.com/docv2/page/get-attributes-202309) · [Consulta de produto](https://partner.tiktokshop.com/docv2/page/get-product-202309)

O preço em BRL é configurado por SKU e validado contra o custo vigente do
Financeiro, com acréscimo de 60% ao preço-base cadastrado. A prévia mostra
também o preço do site. Para publicar, use mídia processada e perfil de
embalagem compatível entre variações. Categorias com certificação ou tabela
de medidas obrigatória podem ser preparadas no Seller Center e vinculadas
depois. [Regras de categoria](https://partner.tiktokshop.com/docv2/page/get-category-rules-202309)

A prévia usa consultas e dados locais. A confirmação procura SKUs já usados,
envia as imagens ao TikTok, chama Check Product Listing e só então envia a
criação para análise com estoque inicial zero. O envio usa a chave oficial
de idempotência. Um envio incerto fica reservado até o vínculo com o anúncio
correspondente. Anúncios ativos já vinculados têm ação explícita para enviar
os preços. [Envio de imagem](https://partner.tiktokshop.com/docv2/page/upload-product-image-202309) · [Validação](https://partner.tiktokshop.com/docv2/page/check-product-listing-202309) · [Criação](https://partner.tiktokshop.com/docv2/page/create-product-202309) · [Atualização de preço](https://partner.tiktokshop.com/docv2/page/update-price-202309)

Confirme os escopos de catálogo e logística em **Manage API**. A flag
`TIKTOK_SHOP_PUBLISH_ENABLED=false` bloqueia novos anúncios e envio de preços
até a homologação. Os testes direcionados usam a API simulada `[MOCK]` e
PostgreSQL descartável.

## Estoque por canal

A [migração 0015](../drizzle/0015_collab_multichannel_stock.sql) mantém a
disponibilidade e as reservas atuais do site, registra movimentos imutáveis e
calcula o saldo físico contabilizado por SKU. A alocação ao TikTok retira as
unidades do saldo livre na mesma transação que registra o comando. A
exclusividade limita a peça a uma unidade física no canal escolhido.

Em **Admin → Estoque → Estoque por canal**, use um SKU vinculado e um armazém
de venda doméstico habilitado. Para iniciar a gestão de anúncios existentes,
zere o saldo anterior no Seller Center e confira vendas e reservas. O worker
publica o lote local somente após observar saldo e reservas remotos zerados.
Consultas periódicas e sinais do webhook identificam divergências. Uma queda
de saldo ou um resultado de envio incerto mantém a retenção sem reposição
automática. [Consulta de estoque](https://partner.tiktokshop.com/docv2/page/inventory-search-202309) · [Atualização de estoque](https://partner.tiktokshop.com/docv2/page/update-inventory-202309)

Para liberar sobras ao site, solicite zerar a disponibilidade no TikTok.
Confira no Seller Center as vendas desde a alocação e informe somente as
unidades que ainda precisam de baixa, com a referência da conferência.
O fechamento exige saldo e reservas zerados no marketplace e ausência de
reservas TikTok no PostgreSQL. A mesma transação baixa as vendas conferidas
e devolve as sobras.

Em homologação, use uma Development Shop BR autorizada, com os escopos
`seller.product.basic`, `seller.product.write` e `seller.logistics`. Habilite
`TIKTOK_SHOP_STOCK_SYNC_ENABLED=true`, que é `false` por padrão, e execute periodicamente
`npm run notifications:process -- --tiktok-shop` com o webhook de inventário
configurado. [Consulta de armazéns](https://partner.tiktokshop.com/docv2/page/get-warehouse-list-202309)

Os ensaios `--sales-channels` e `--journey` passaram em PostgreSQL 18.7
descartável. Cobriram checkout e alocação concorrentes pela última unidade,
repetição de comandos, dois workers, resposta ambígua, saldo remoto reduzido,
reservas remotas, webhook mais recente e devolução de sobras. O TikTok foi
simulado com `[MOCK]`.

## Importação de pedidos

A [migração 0016](../drizzle/0016_collab_tiktok_shop_orders.sql) reaproveita
`orders`, `order_items`, `stock_reservations`, `stock_movements` e a fila
durável por conexão e ID do TikTok. O webhook sinaliza uma consulta autenticada
ao detalhe oficial. A importação compara o timestamp oficial com a última
sinalização e com o estado já aplicado. Cada identificador de item corresponde
a uma unidade, inclusive quando um pedido repete o mesmo SKU. O pedido
preserva os valores em BRL da API e o status oficial.
[Detalhe do pedido](https://partner.tiktokshop.com/docv2/page/get-order-detail-202507) · [Estados e itens](https://partner.tiktokshop.com/docv2/page/order-api-overview)

O dashboard identifica a origem e indica falhas de vínculo ou alocação.
O saldo reservado sai da disponibilidade alocada ao TikTok. A confirmação
de envio baixa a unidade física correspondente. O cancelamento libera a
reserva ainda ativa de volta ao lote TikTok. Devolução física de item já
enviado depende de conferência. Pedidos do marketplace dispensam conta local
e usam pagamento e logística do TikTok. Dados do comprador e da entrega
continuam disponíveis no Seller Center conforme as permissões da loja.

Em uma Development Shop BR, conceda `seller.order.info` e cadastre
`ORDER_STATUS_CHANGE` no endpoint HTTPS de webhooks. Ative
`TIKTOK_SHOP_ORDER_IMPORT_ENABLED=true` e execute periodicamente
`npm run notifications:process -- --tiktok-shop`. A flag vem desativada.
A fila reaproveita os webhooks que já foram registrados. Pedidos que nunca
geraram um sinal no sistema dependem de uma futura busca histórica.
O processamento cobre o estoque do vendedor. Fulfillment pelo marketplace
e kits virtuais ficam para revisão.

Os ensaios em PostgreSQL 18.7 descartável cobriram webhooks duplicados,
dois workers, dados oficiais atrasados, eventos fora de ordem, envio parcial,
cancelamento e rollback por saldo insuficiente. O TikTok foi simulado. A
jornada do site também passou com a migração 0016.

## Pós-venda

A [migração 0017](../drizzle/0017_collab_tiktok_shop_after_sales.sql) guarda o
caso por loja e ID do TikTok, os itens de origem, o lançamento de reembolso e
a decisão de estoque de cada unidade. Os webhooks de cancelamento e
devolução alimentam a fila existente. O worker confirma o caso pela API
e compara a versão oficial antes de aplicar os efeitos.
[Visão geral do pós-venda](https://partner.tiktokshop.com/docv2/page/650b2001bace3e02b76db38a)

| Operação                          | Contrato                                          | Permissão                    |
| --------------------------------- | ------------------------------------------------- | ---------------------------- |
| Consultar cancelamentos           | `POST /return_refund/202602/cancellations/search` | `seller.return_refund.basic` |
| Consultar devoluções e reembolsos | `POST /return_refund/202602/returns/search`       | `seller.return_refund.basic` |

O dashboard mostra o total reembolsado ao comprador após a conclusão
confirmada pelo TikTok. O total original do pedido e o fluxo financeiro
do Mercado Pago permanecem preservados. Casos sobrepostos, valores
divergentes e valores acima do total seguem para conciliação. Aprovações e
emissão de reembolso continuam sob controle do seller no Seller Center.

Um cancelamento com indicação oficial de reposição libera apenas a reserva
ativa dos itens confirmados. Quando a condição física precisa ser
conferida, registre a vistoria no pedido. Uma peça apta que já teve baixa
volta uma vez à alocação TikTok, em revisão de saldo. Item ausente ou
avariado segue sem reposição. Reembolso sem devolução tem efeito financeiro.

Em uma Development Shop BR, confirme o escopo em **Manage API**, cadastre
`CANCELLATION_STATUS_CHANGE` e `RETURN_STATUS_CHANGE` no webhook da integração,
e habilite `TIKTOK_SHOP_AFTER_SALES_ENABLED=true`. Execute periodicamente
`npm run notifications:process -- --tiktok-shop`. O botão **Consultar TikTok**
no pedido recupera casos sem notificação. O fluxo unificado de RMA depende
da habilitação do app e não faz parte desta etapa.
[Webhooks oficiais](https://partner.tiktokshop.com/docv2/page/64f1997e93f5dc028e357341)

Em PostgreSQL 18.7 descartável, os ensaios passaram com API simulada
`[MOCK]`. Cobriram cancelamento parcial, atualização atrasada, reentrega,
reembolso sem retorno de mercadoria, reposição concorrente, devolução
rejeitada, item avariado e recuperação por consulta paginada. A jornada
do site com Mercado Pago também passou.

## Pagamentos e logística por canal

O site usa o Checkout Pro de Preferências do Mercado Pago e a cotação
existente do Melhor Envio. A tentativa de pagamento autoriza um envio de
criação da preferência por vez. Após uma resposta incerta, a recuperação
consulta a referência do pedido e reutiliza a preferência encontrada. Os
pedidos TikTok ficam no pagamento do marketplace.
[Preferências Checkout Pro](https://www.mercadopago.com.br/developers/pt/reference/online-payments/checkout-pro-preferences/overview)

### Logística de saída

**Bloqueio da conta COLLAB.** A modalidade logística ainda não foi comprovada
no Seller Center. As operações externas de logística exigem
`TIKTOK_SHOP_ENABLED=true`, `TIKTOK_SHOP_LOGISTICS_ENABLED=true` e
`TIKTOK_SHOP_LOGISTICS_CONFIRMATION`, um JSON server-only com `shopId`,
`environment` (`sandbox` ou `production`), `mode` (`TIKTOK` ou `SELLER`) e
`confirmationReference` (referência verificável na Central do Vendedor).
A confirmação deve coincidir com a loja, o ambiente e a modalidade devolvida
pela API para o pedido e o pacote. A flag vem desativada e a confirmação vazia.

Em **Admin → Pedidos → Logística TikTok Shop**, o painel consulta status,
transportadora e rastreio do pacote em tempo real. A ação **Atualizar
rastreamento** consulta os eventos do pedido. O webhook de status continua
atualizando o pedido local pelo pipeline de importação existente.

Em **TikTok Shipping**, o despacho usa a postagem ou a janela de coleta
oferecida para o próprio pacote. **Abrir etiqueta oficial** busca o PDF A6
existente quando o pacote chega a `PROCESSING/RTS`. Em **Seller Shipping**,
o despacho informa o código recebido da transportadora e o ID confirmado na
lista oficial. A contratação e a etiqueta do vendedor ficam com o provedor
autorizado. O despacho exige situação fiscal `NO_NEED` ou
`INVOICE_UPLOADED`. A regularização da NF-e e os pacotes combinados entre
pedidos são tratados no Seller Center.
[Política de envio BR](https://seller-br.tiktok.com/university/essay?knowledge_id=3023422608852744&lang=pt-BR) · [Despacho](https://partner.tiktokshop.com/docv2/page/650aa4f1defece02be6e7cb1) · [Etiqueta](https://partner.tiktokshop.com/docv2/page/get-package-shipping-document-202309) · [Fluxo fiscal BR](https://partner.tiktokshop.com/docv2/page/br-market-updated-api-workflow-to-support-order-invoice-and-warehouse)

A migração `0018_collab_tiktok_shop_dispatches` reserva uma tentativa por loja
e pacote no PostgreSQL antes de chamar a API. Se a resposta se perder, **Conferir
despacho** compara os dados oficiais com a tentativa existente. Se o TikTok
ainda não confirmar, o operador confere o pacote no Seller Center. A ação de
conferência é somente leitura no TikTok.

Em PostgreSQL 18.7 descartável, os mocks validaram o bloqueio sem confirmação,
a exigência fiscal, a transportadora elegível, coleta e postagem, rastreio em
ordem cronológica e o isolamento das etiquetas. Também validaram a concorrência
no despacho e a reconciliação após perda da resposta, com uma única chamada de
despacho por pacote.

No envio pelo vendedor, a cotação do Melhor Envio exige autorização oficial
da loja para essa contratação e transportadora ativa na opção de entrega do
pacote. Preencha `TIKTOK_SHOP_MELHOR_ENVIO_AUTHORIZATION` somente após essa
confirmação. O JSON server-only contém `shopId`, `environment`,
`warehouseId`, `deliveryOptionId`, `shippingProviderId`, `melhorEnvioServiceId`
no formato `empresa:serviço`, `originPostalCode`, `approvalReference` e
`expiresAt` em ISO 8601. O sistema verifica a transportadora pela API oficial,
usa somente o serviço autorizado e exige que o pacote seja compatível com um
volume. A etiqueta do envio pelo vendedor é resolvida no fluxo autorizado
pela plataforma. As variáveis são opcionais e a flag vem desativada.
[Transportadoras autorizadas](https://partner.tiktokshop.com/docv2/page/650aa48d4a0bb702c06d85cd) · [Termos BR](https://seller-br.tiktok.com/university/essay?identity=1&knowledge_id=3268441302615809)

Após confirmar a modalidade com a COLLAB, configure uma Development Shop BR
com `seller.order.info`, `seller.fulfillment.basic` e `seller.logistics`.
Valide a disponibilidade das operações aplicáveis àquela modalidade. Em um
pedido de teste, confira a NF-e, as opções do pacote, o despacho, a etiqueta
quando aplicável e a evolução do rastreio. A cotação do Melhor Envio depende
da autorização específica descrita acima.

Os ensaios em PostgreSQL 18.7 descartável passaram com provedores simulados.
Validaram o bloqueio cruzado de canais, a recuperação de preferência após
falha, a concorrência no checkout, a etiqueta de pacote elegível e a cotação
condicionada à transportadora aprovada. A jornada existente do site
também passou.

## Extratos e conciliação financeira

- **Admin → Financeiro → Financeiro TikTok Shop** importa extratos BRL por
  intervalos de até sete dias UTC. Usa **Get Statements** `202309` e **Get
  Transactions by Statement** `202501`. A flag `TIKTOK_SHOP_FINANCE_ENABLED`
  vem desativada. A loja precisa estar conectada e ter a permissão
  `seller.finance.info` aprovada. A validação contra a conta real da COLLAB
  segue pendente. [Extratos](https://partner.tiktokshop.com/docv2/page/get-statements-202309)
  · [Transações de extrato](https://partner.tiktokshop.com/docv2/page/get-transactions-by-statement-202501)
- A migração `0019_collab_tiktok_shop_finance` registra extratos e lançamentos
  por loja e identificador externo. A importação confere paginação, moeda,
  quantidade, totais e estado da transferência. Divergências ficam em revisão,
  com os valores anteriormente importados preservados. Valores estimados em
  aberto ficam fora da apuração. Reservas alteram o valor a transferir, sem
  compor receita ou despesa.
- A venda, os descontos do vendedor e da plataforma, as comissões do TikTok e
  de afiliados, as taxas, os tributos do marketplace, o frete, os reembolsos e
  os ajustes aparecem conforme o extrato. O cálculo parte do líquido reportado
  uma vez por lançamento. O pós-venda serve de evidência de conferência.
  Ajustes sem pedido ficam no extrato para tratamento contábil da loja.
- A apuração reserva ao artista 60% do preço final da mercadoria registrado
  no pedido. Cada gestora parte de 20%. A margem das gestoras é o valor
  efetivamente liquidado dentro do preço da mercadoria, menos a parcela do
  artista e os encargos comprovados fora do extrato. O cálculo divide essa
  margem igualmente e registra o centavo indivisível. Valor liquidado acima
  do preço da mercadoria fica evidenciado fora do rateio.
- Reembolso confirmado precisa aparecer no extrato. O valor liquidado já
  inclui o efeito do reembolso e dos encargos do marketplace. A parcela do
  artista permanece a mesma. Margem insuficiente, reserva pendente vinculada
  ao pedido e reserva sem vínculo no extrato exigem conferência. A aprovação
  fiscal continua obrigatória.
- A apuração registra ator, evidência e valores, sem movimentar dinheiro ou
  criar repasses no módulo Mercado Pago. Um novo lançamento vinculado ao pedido
  invalida a apuração anterior para conferência. A versão 2 da evidência
  sinaliza as apurações TikTok anteriores para revisão e preserva seus registros.
  A TTS 19.1 alinhou as novas precificações do site à regra TikTok. Os
  snapshots do site guardam a versão registrada na venda.
- PostgreSQL 18.7 descartável validou paginação incompleta, reimportação,
  duplicidade entre extratos, conferência de totais e atualização do pagamento.
  Os mocks também cobrem parcela protegida após reembolso, margem insuficiente,
  arredondamento e registro concorrente da mesma apuração.

### TTS 19.1 · Paridade financeira do site

- Antes da correção, uma base de R$ 100 gerava R$ 140 no site. O cenário
  `collab-pricing-v3` reutiliza a fórmula TikTok e gera R$ 160. O pedido
  congela R$ 96 para o artista e R$ 32 brutos para cada gestora. Quando há
  vários artistas, o centavo é distribuído pela maior fração, com desempate
  estável por ID. O frete é separado.
- O fechamento do site reutiliza a conciliação que confere o líquido
  liberado do Mercado Pago. Taxa e retenção do provedor são contabilizadas
  uma vez. Somente tributos e despesas adicionais comprovados reduzem a
  margem restante das gestoras. Margem negativa leva o pedido à revisão e
  impede a liberação dos repasses. O fluxo de cotação do Melhor Envio segue
  o mesmo contrato.
- A migração incremental `0022_collab_site_pricing_v3` adiciona as
  validações do cenário e do snapshot. Pedidos, cenários e repasses
  anteriores mantêm sua versão. Antes de ativar esta revisão, aplique a
  migração no ambiente aprovado e valide cenários padrão v3 para produtos
  e variações em venda. O checkout exige o novo cenário para pedidos novos.
- Passaram 25 testes financeiros e a verificação do manifesto. O ensaio
  financeiro em PostgreSQL descartável validou o preço aprovado, o pedido
  com frete separado, a liquidação simulada, a idempotência, o reembolso e
  o bloqueio do fechamento com margem negativa.

## Reconciliação periódica

- O mesmo worker pode executar um ciclo com
  `npm run notifications:process -- --tiktok-shop` ou aguardar um minuto
  entre ciclos com `--watch`. A flag `TIKTOK_SHOP_RECONCILIATION_ENABLED`
  vem desligada. O worker também exige a habilitação geral do TikTok e as
  flags de pedidos, estoque e financeiro para os respectivos domínios. A
  leitura logística exige confirmação da modalidade e da loja.
- A migração `0020_collab_tiktok_shop_reconciliation` usa
  `sales_channel_sync_state` para reservar cada recurso por loja, registrar
  falhas, armazenar o cursor e concluir a janela antes de avançar a marca
  de leitura. O processo reaproveita o backoff da fila e recupera reservas
  interrompidas. Os logs mostram contagens, sem os corpos das respostas.
- **Pedidos.** Busca atualizações pela API oficial em janelas de até um dia,
  com sobreposição de dez minutos e atraso de segurança de dois minutos.
  Começa pelos últimos sete dias e segue avançando o cursor a cada ciclo
  até acompanhar a loja. Em dia, consulta a cada dez minutos. IDs novos
  ou versões mais recentes entram na fila já usada pelo webhook. A
  importação oficial continua responsável pelos estados do pedido e pelas
  movimentações de estoque. [Get Order List](https://partner.tiktokshop.com/docv2/page/get-order-list-202309)
- **Estoque e catálogo.** O worker de estoque mantém as reservas, registra
  divergências por SKU e passa a observar alocações a cada quinze minutos,
  com prioridade para sinais do webhook. O ciclo diário do catálogo percorre
  anúncios vinculados por ID e confere status, título, categoria, SKUs e
  preço. Um sinal de catálogo adianta a conferência com intervalo mínimo de
  quinze minutos após o último ciclo. Divergências ficam em
  `sales_channel_products.reconciliation_issue` para revisão.
- **Logística.** A recuperação do status do pedido usa a fila de pedidos.
  A cada trinta minutos, pacotes com despacho registrado na COLLAB e ainda
  sem estado final podem ser consultados. O worker confere identidade e
  modalidade e verifica se o despacho incerto foi aceito. O processo
  consulta o pacote e registra o retorno, sem acionar despacho ou etiqueta.
- **Financeiro e autorização.** A cada seis horas, o worker consulta
  extratos oficiais e reutiliza lançamentos já armazenados. Detalha
  extratos novos, com alteração detectada ou com detalhe há mais de um
  dia no intervalo recente. A cada dia, verifica também pagamentos antigos
  ainda pendentes. O serviço existente confere a autorização a cada seis
  horas ou quando o token expira em até um minuto, com sua própria
  proteção contra renovação concorrente. [Extratos](https://partner.tiktokshop.com/docv2/page/get-statements-202309)
  · [Autorização](https://partner.tiktokshop.com/docv2/page/6507ead7b99d5302be949ba9)
- Em PostgreSQL 18.7 descartável, os mocks recuperaram pedidos sem
  webhook, retomaram a segunda página após indisponibilidade, ignoraram o
  pedido repetido e recuperaram uma reserva de execução interrompida. O
  ensaio também conferiu divergências de catálogo e estoque, atualização
  logística e mudança no pagamento sem reler o detalhe do extrato.

## Dashboard multicanal

- **Admin → TikTok Shop** reúne a conexão, a lista de anúncios e o estado
  das sincronizações. A lista filtra vínculos, envios em conferência,
  rascunhos e divergências. Os editores existentes mantêm a vinculação, os
  preços configurados por SKU, a prévia e o envio para análise.
- **Estoque** exibe saldo livre e reservas do site, saldo alocado e
  reservado no TikTok e a última disponibilidade observada no marketplace.
  O filtro de divergências abre os SKUs para conferência no fluxo existente.
  **Pedidos** filtra por origem e **Financeiro** alterna entre as operações
  do site e os extratos TikTok.
- O ADMIN pode solicitar reconciliação por recurso e reenfileirar uma
  importação com erro da loja configurada. Os comandos preservam o cursor
  e as execuções em andamento. As ações continuam sujeitas às flags e à
  confirmação logística. A etapa usa as tabelas existentes.
- PostgreSQL 18.7 descartável validou os filtros de pedidos e anúncios, a
  leitura de saldos e divergências, a solicitação sem sobrescrever uma
  execução em andamento e o reprocessamento restrito à loja. A jornada do
  site também passou.

## Notificações administrativas

- A migração `0021` usa a outbox e as tentativas da Etapa 2.13.1. Os
  avisos do TikTok entram na mesma transação do evento e seguem para os
  destinatários administrativos existentes. O histórico do pedido mostra
  seus avisos e o estado de cada envio.
- Pedidos com ação de envio disponível, cancelamentos confirmados totais
  ou parciais, divergências de estoque e falhas de sincronização geram
  avisos. Os lembretes de despacho e entrega à transportadora ficam
  disponíveis 24 horas antes do prazo oficial (`rts_sla_time` e
  `tts_sla_time`) e são encerrados quando perdem a validade.
  [Estados e prazos dos pedidos](https://partner.tiktokshop.com/docv2/page/order-api-overview)
- O aviso de vencimento usa o webhook oficial e deduplica entregas com o
  mesmo vencimento. Ative a assinatura `UPCOMING_AUTHORIZATION_EXPIRATION`
  no Partner Center ao homologar a Development Shop BR.
  [Webhooks do TikTok Shop](https://partner.tiktokshop.com/docv2/page/64f1997e93f5dc028e357341)
- PostgreSQL 18.7 descartável e transporte simulado validaram duplicidade,
  falha com rollback de pedido e estoque, retentativa com a mesma chave e
  reconciliação após uma interrupção de envio. A configuração usa as flags
  e os destinatários administrativos já existentes.

## Validação final local

- A suíte multicanal com provedores simulados passou em PostgreSQL 18.7
  descartável. A suíte completa aprovou 30 cenários, incluindo checkout no
  Edge, Mercado Pago, Melhor Envio simulado, concorrência pela última
  unidade, pós-venda e atomicidade das notificações.
- A suíte unitária aprovou 190 casos naquela rodada. As falhas do S3
  descartável e do build da vitrine foram resolvidas na TTS 20.1.
- Build do aplicativo, lint, typecheck, autenticação no Edge e manifesto
  das 22 migrações passaram. O npm audit retornou zero vulnerabilidades e
  o Gitleaks não encontrou segredos no histórico nem nos arquivos
  versionáveis da árvore de trabalho.

### TTS 20.0 · Visibilidade do catálogo e da mídia

- O filtro do catálogo persistido incluía rascunhos. Por isso, a categoria e
  o artista contavam três produtos no CRUD, embora só dois estivessem
  publicados. A listagem, a busca, o detalhe e as contagens públicas agora
  usam a mesma elegibilidade de publicação.
- A rota pública de mídia reutilizava o filtro permissivo em modo local.
  A consulta agora exige produto publicado com data e artista ativo. A
  prévia autenticada continua usando a entrega administrativa.
- As duas asserções de mídia afetadas passaram. O CRUD em PostgreSQL
  descartável passou com os mesmos dois produtos esperados e verificou
  acesso administrativo e bloqueio público das imagens de rascunho e
  arquivado. A rodada não reavaliou o S3 nem a vitrine demonstrativa.

### TTS 20.1 · S3 local e vitrine demonstrativa

- O Docker liberava o teste antes de o S3Mock servir o bucket. A conexão
  local foi interrompida nessa janela e `HeadBucket` respondeu cerca de
  20 segundos depois. O teste agora aguarda essa resposta por até 60 segundos,
  limita cada consulta a 3 segundos e abre uma nova conexão após o reinício.
- A lista de cópia da vitrine exigia cinco imagens removidas, começando por
  `artistas-coletivo.webp`. O pacote demonstrativo agora usa o pôster existente
  `collab-hero-poster.webp` na capa. As fichas de exemplo usam o estado de
  imagem indisponível. Os controles de acesso à mídia da TTS 20.0 foram preservados.
- `npm run test:integration:media`, `npm run build:showcase` e
  `npm run test:showcase` passaram. O teste S3 verificou upload, leitura,
  persistência após reinício e remoção. A vitrine confirmou o pôster, o aviso
  de imagem indisponível e a ausência dos caminhos antigos nas páginas testadas.
- O pôster já existe no checkout local e precisa entrar no versionamento
  junto com a correção para que outros checkouts gerem a vitrine.

### TTS 21.0 · Diagnóstico do catálogo persistido na Railway

- **Causa.** `src/lib/catalog/source-config.ts` oferece `demo` e
  `persisted-local`. O segundo exige `DATABASE_ENVIRONMENT=local`,
  `MIGRATION_TARGET=local-admin-postgres` e o banco e usuário locais em
  `127.0.0.1:55432`. Em `src/lib/server/catalog.ts`, todas as leituras
  persistidas passam por `localDatabase()`, que confere o marcador
  `COLLAB_LOCAL_DEVELOPMENT_DATABASE` e PostgreSQL 18. A prévia administrativa
  reutiliza essa proteção. `src/lib/server/shipping.ts` também exige
  `persisted-local`, portanto o modo `demo` bloqueia a cotação necessária ao
  checkout Mercado Pago, mesmo com painel e worker conectados ao PostgreSQL.
- **Runtime.** `src/lib/server/database.ts` usa `DATABASE_URL` privada,
  Drizzle e Postgres.js sobre TCP/TLS do Node.js, com até cinco conexões por
  processo e 10 segundos para conectar. Web, dashboard e worker usam esse
  módulo. Execute consultas do catálogo após
  `connection()` em runtime Node.js, com os limites de `Suspense` já usados
  pelo catálogo. O DNS `*.railway.internal` funciona entre serviços do mesmo
  ambiente e fica disponível após o build. Homologue com PostgreSQL 18,
  credencial de aplicação e a referência privada do mesmo banco primário na
  web e no worker. A conectividade do ambiente real ainda precisa ser verificada.
  [Rede privada da Railway](https://docs.railway.com/networking/private-networking/how-it-works) ·
  [PostgreSQL na Railway](https://docs.railway.com/databases/postgresql)
- **Menor correção proposta.** Acrescentar `CATALOG_DATA_SOURCE=persisted-railway`
  para as leituras públicas e o frete, reutilizando o repositório e os DTOs
  existentes. Validar o destino privado esperado, a identidade e o schema do
  banco com preflight somente leitura, mantendo as credenciais de operação fora
  da aplicação. Preservar os guards do `persisted-local`, da prévia `ADMIN`, dos
  runners e do health check local. No modo persistido, falhas de configuração
  ou conexão devem ser explícitas, com recuperação de falhas transitórias.
  Revisar os dois ramos de mídia que hoje comparam `persisted-local` para manter
  a elegibilidade da TTS 20.0, o bucket privado e `private, no-store` para a
  entrega persistida. Usar a mesma fonte no build e no start para evitar um
  aviso demonstrativo pré-renderizado no artefato persistido.
- **Impactos e riscos.** O catálogo já lê o saldo do site em
  `product_variations.available_quantity`. A alocação TikTok debita esse saldo
  sob bloqueio transacional, e o checkout revalida preço e saldo antes de criar
  a reserva. Manter os serviços, as transações e os provedores por canal.
  Confirmar o manifesto existente, incluindo `0015` para os controles de estoque
  e `0022` para a precificação. O catálogo aceita cenários validados legados,
  enquanto pedidos novos exigem `collab-pricing-v3`. Conferir a versão dos SKUs
  vendáveis antes de ativar o checkout e preservar os snapshots históricos.
  Os principais riscos são banco incorreto, schema incompleto, conteúdo do
  catálogo pré-renderizado e atraso na atualização do saldo no marketplace.
- **Aceite futuro.** Build sem acesso ao PostgreSQL privado. Em homologação
  autorizada, um SKU publicado no painel aparece no site e no mapeamento TikTok
  com a mesma identidade, inclusive num slug ausente das fixtures. Confirmar
  bloqueio para destino incorreto e falha de banco sem fallback demonstrativo,
  proteção de mídia e prévia local. Com provedores simulados, testar cotação e
  checkout, disputa pela última unidade, exclusividade por canal e retentativa
  idempotente. Validar a regra vigente com base de R$ 100, preço de R$ 160,
  parcelas de R$ 96/R$ 32/R$ 32 antes dos encargos, dedução única dividida
  entre as gestoras e bloqueio de margem negativa no fechamento.
- **TTS 20.1.** `public/images/collab-hero-poster.webp` segue presente no
  checkout e fora do índice do Git (`??`). O arquivo precisa acompanhar a
  correção da vitrine no versionamento. A TTS 21.0 registrou apenas o diagnóstico
  e a proposta.

### TTS 21.1 · Catálogo persistido na Railway

- `CATALOG_DATA_SOURCE=persisted-railway` usa o mesmo `DATABASE_URL` privado e
  o pool Postgres.js em runtime Node.js para o catálogo, o checkout, o painel e
  o worker. O modo valida o host `*.railway.internal`, PostgreSQL 18 primário,
  banco e usuário da conexão, comentário do banco e checksums do manifesto.
  Confere também a visão de estoque e o gatilho de reservas. A checagem inicial
  é somente leitura e permite nova tentativa após falha. O build usa a mesma
  seleção da fonte e dispensa conexão ao PostgreSQL.
- `persisted-local`, a prévia `ADMIN` e as reservas transacionais mantêm suas
  proteções. O catálogo só oferece preços validados em `collab-pricing-v3` para
  novas compras. SKUs com preço próprio incompatível ficam fora do saldo
  vendável e têm carrinho e frete bloqueados. Os snapshots dos pedidos anteriores
  seguem pela versão original. A mídia persistida mantém bucket privado,
  elegibilidade da TTS 20.0 e `private, no-store`.
- PostgreSQL 18.7 descartável aprovou o CRUD e a jornada com o mesmo produto no
  painel, site e mapeamento TikTok, a disputa pela última unidade, a rejeição do
  marcador e do ledger divergentes, a recuperação de falha de conexão, o bloqueio
  do preço legado, a cotação e a preferência do checkout com provedores simulados.
  Passaram 27 testes unitários direcionados e o build com endereço PostgreSQL
  inacessível. No servidor do build, a rota do carrinho devolveu erro de
  indisponibilidade sem conteúdo demonstrativo.
- O pôster WebP existente de 620 × 1100 foi conferido e adicionado ao índice do
  Git. Nenhuma troca de imagem foi necessária.
- **Homologação pendente.** Referenciar o mesmo PostgreSQL privado na web e no
  worker, usar `persisted-railway` em ambos, configurar
  `COLLAB_RAILWAY_DATABASE_MARKER` com o comentário do banco aprovado e conceder
  leitura do ledger ao papel de aplicação. Use um marcador exclusivo por banco,
  com prefixo `COLLAB_RAILWAY_` e sufixo de 3 a 64 letras maiúsculas, dígitos ou
  sublinhados. Conferir o manifesto por preflight somente leitura e validar a
  conexão privada e os provedores no ambiente autorizado antes da ativação.

### TTS 22.0 · Validação consolidada local

| Verificação                               | Resultado                                                                                                                                                                                                                                         |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Testes unitários                          | 194 passaram, sem falhas ou pulos.                                                                                                                                                                                                                |
| Integração em PostgreSQL 18.7 descartável | 32 testes passaram na suíte principal. O cenário separado de política e credenciais legadas também passou (1 teste).                                                                                                                              |
| Jornada de checkout                       | O runner dirigido aprovou 2 testes e o subprocesso de runtime Railway aprovou 1. O Edge aprovou cliente, ADMIN, carrinho simulado, favoritos e navegação em 320, 768 e 1280 px.                                                                   |
| S3 e vitrine                              | Um cenário S3 aprovou upload, leitura, persistência após reinício e remoção. O build e o smoke da vitrine passaram, incluindo 17 páginas, o pôster e a ausência de rotas privadas.                                                                |
| Build, lint e typecheck                   | A aplicação compilou em `persisted-railway` com um PostgreSQL propositalmente inacessível. O lint aprovou 437 arquivos e o typecheck passou. A rota local do carrinho retornou HTTP 400 com erro de indisponibilidade e sem dados demonstrativos. |
| Gitleaks e npm audit                      | Zero achados do Gitleaks em 24 commits e 491 arquivos versionáveis. O npm audit retornou zero vulnerabilidades nas 199 dependências reportadas.                                                                                                   |
| Manifesto e pôster                        | As 23 migrações e seus checksums passaram na validação offline. `public/images/collab-hero-poster.webp` está no índice do Git e ainda aguarda commit.                                                                                             |

- O site e o TikTok validaram a regra `collab-pricing-v3` e a preservação do
  histórico. A base de R$ 100 chega a R$ 160, com R$ 96 para o artista e R$ 32
  para cada gestora antes dos encargos. Taxas e impostos reduzem igualmente as
  parcelas das gestoras, uma vez por encargo. Margem negativa bloqueia o fechamento.
- Os testes confirmaram isolamento de Mercado Pago, Melhor Envio e TikTok Shop,
  disputa pela última unidade com uma única reserva ou alocação e idempotência
  de pedidos, webhooks, notificações e conciliação. Também passaram a verificação
  de acesso à mídia privada e a proteção de credenciais.
- A rodada local terminou sem falhas ou bloqueios. A homologação ainda depende
  da conexão privada da Railway e da validação com a Development Shop BR e os
  provedores autorizados. A rodada usou instâncias descartáveis, dados sintéticos
  e provedores simulados nos fluxos comerciais.

### TTS 24.0 · Runner de migrações de homologação

Execute os comandos abaixo em uma tarefa de operador separada, com Node.js 24,
o SHA aprovado e acesso à rede privada do ambiente. O dry-run é o modo padrão,
abre transação somente leitura e lista as pendências sem criar o ledger.

```sh
npm run db:migrate:homologacao -- --dry-run
npm run db:migrate:homologacao -- --apply
```

1. Configure `MIGRATION_TARGET=railway-homologation` na tarefa do operador.
   O runner aceita `RAILWAY_ENVIRONMENT_NAME=homologacao` e exige
   `RAILWAY_PROJECT_ID` e `RAILWAY_ENVIRONMENT_ID` do ambiente. Use a URL
   privada do papel operador em `COLLAB_HOMOLOGATION_DATABASE_URL` e o
   comentário real do banco em `COLLAB_RAILWAY_DATABASE_MARKER`, com prefixo
   `COLLAB_RAILWAY_HOMOLOGACAO_`. O papel precisa ler `pg_control_system()`
   para identificar o cluster. Guarde essa credencial fora da web e do worker.
   [Variáveis do sistema Railway](https://docs.railway.com/variables/reference)
2. Rode o primeiro dry-run. Confirme a identidade observada, o SHA-256 do
   manifesto e a lista de pendências. O runner verifica PostgreSQL 18 primário,
   banco, papel, comentário, fingerprint e o prefixo do ledger em `public`.
   Um schema populado com ledger ausente ou vazio, lacunas e checksums
   divergentes interrompem a execução.
3. Faça e confira o backup, restaure em clone e ensaie a sequência pendente.
   Guarde o JSON de evidências e o dump custom em caminhos absolutos e
   privados, fora do Git e de pastas sincronizadas. Em `formatVersion: 1`,
   informe `project` com o UUID do projeto, `environment` como `homologacao`,
   `sourceFingerprintSha256`, `migrationManifestSha256` e `postgresMajor: 18`.
   Inclua `backupPath`, `backupSha256`, `backupSizeBytes`,
   `pgRestoreListSha256`, `sourceCatalogSha256`, `restoredCatalogSha256`,
   `sourceObjectCount`, `restoredObjectCount`, `createdAt`, `verifiedAt` e
   `restoreVerifiedAt`. Compare inventários equivalentes na origem e no clone
   e registre os horários em ISO 8601. Refazer o backup se a origem mudar ou
   a evidência ultrapassar 24 horas. [Backup e restauração](database-migrations.md)
4. Configure `COLLAB_HOMOLOGATION_DB_FINGERPRINT` com o valor conferido e
   `COLLAB_HOMOLOGATION_BACKUP_EVIDENCE_PATH` com o caminho do JSON. Rode
   novamente o dry-run para obter a confirmação vinculada ao fingerprint, ao
   manifesto, ao dump e à lista atual de pendências. Na janela aprovada, pause
   as escritas e os workers, configure `COLLAB_HOMOLOGATION_MIGRATION_APPROVAL`
   com essa confirmação e execute `--apply`. Com pendências, só essa combinação
   autoriza DDL. Uma reexecução com o ledger completo encerra sem escritas.
5. Confira o ledger e o catálogo com novo dry-run antes de retomar operações.
   O lock transacional compartilhado recusa concorrência, e o executor grava
   o DDL pendente e o ledger na mesma transação. Diante de falha ou resultado
   incerto, confira o estado antes de tentar novamente.

O ensaio dirigido `npm run test:integration:db -- --homologacao` passou com
7 testes em PostgreSQL 18.7 descartável. O ensaio incluiu backup e restauração
reais em clone, bloqueio de alvo incorreto e concorrência, inconsistências do
ledger e reversão após falha no DDL da `0022`. Com as 22 primeiras migrações
registradas, aplicou somente a `0022` e preservou o histórico. A reexecução pelo
comando real registrou zero aplicações. TypeScript e lint direcionado passaram.
A aplicação à Railway aguarda a janela autorizada, o papel de operador, o
preflight do alvo real e a evidência de restauração.

### TTS 24.1 · Checkout de teste em runtime otimizado

- O ambiente comercial segue a classificação da Railway e a identidade do
  catálogo. Em `homologacao`, `persisted-railway` precisa usar um PostgreSQL
  com marcador `COLLAB_RAILWAY_HOMOLOGACAO_<SUFIXO>`, conferido no banco antes
  das chamadas aos provedores. Esse modo aceita `MERCADO_PAGO_ENVIRONMENT=test`
  e `MELHOR_ENVIO_ENVIRONMENT=sandbox` mesmo com `NODE_ENV=production`.
  Produção aceita somente os modos de produção.
- O Checkout Pro usa o `init_point` da preferência. O back-end confere o
  vendedor de teste no `/users/me` antes de reservar estoque e confere o
  recebedor ao criar ou recuperar preferências. O webhook mantém assinatura,
  valor, recebedor e `live_mode` sob validação e também confere o ambiente da
  tentativa gravada. A regra `collab-pricing-v3`, as reservas transacionais e
  o isolamento dos pedidos TikTok foram preservados.
  [Contas de teste](https://www.mercadopago.com.br/developers/pt/docs/checkout-pro-preferences/test-accounts) ·
  [Redirecionamento do Checkout Pro](https://www.mercadopago.com.br/developers/pt/reference/online-payments/checkout-pro-preferences/overview) ·
  [Identidade do usuário](https://developers.mercadolivre.com.br/pt_br/realizacao-de-testes/servico-consulta-de-usuarios)
- Em homologação, usar um app e credenciais separados da produção. Configurar
  o token do vendedor de teste, seu ID em `MERCADO_PAGO_COLLECTOR_ID` e o
  segredo das notificações de teste em `MERCADO_PAGO_WEBHOOK_SECRET`. Usar a
  origem HTTPS de `BETTER_AUTH_URL` em `MERCADO_PAGO_RETURN_BASE_URL`. Cadastrar
  `/api/webhooks/mercado-pago` para notificações `payment` do ambiente de teste.
  Na janela aprovada, habilitar `MERCADO_PAGO_CHECKOUT_ENABLED=true` e usar o
  comprador e o cartão de teste oficiais.
  [Compra de teste](https://www.mercadopago.com.br/developers/pt/docs/checkout-pro-preferences/integration-test/test-purchases)
- Pagamentos feitos com credenciais de teste não disparam o webhook do
  Checkout Pro. Para homologar, confirmar o pagamento de teste no Mercado Pago
  e usar `Enviar teste`, em `Suas integrações`, para verificar separadamente
  a entrega e a assinatura do webhook. A transição automática do pedido e
  seus efeitos no PostgreSQL são verificados na jornada isolada com mocks.
  [Notificações do Checkout Pro](https://www.mercadopago.com.br/developers/pt/docs/checkout-pro-preferences/payment-notifications) ·
  [Simulador oficial](https://www.mercadopago.com.br/developers/pt/docs/checkout-pro-preferences/additional-settings/optional-notifications)
- No Melhor Envio, configurar o aplicativo OAuth do sandbox com escopo
  `shipping-calculate` e suas próprias credenciais e tokens. O sandbox tem
  cobertura reduzida de transportadoras. O fluxo só cota frete. Se o token
  expirar, reautorizar pelo fluxo oficial e atualizar os segredos da
  homologação. A renovação automática segue bloqueada enquanto faltar
  persistência segura de tokens. [Sandbox do Melhor Envio](https://docs.melhorenvio.com.br/docs/sandbox)
- Passaram 21 testes unitários de pagamento e frete, as duas verificações do
  runner PostgreSQL e seu subprocesso de checkout, com provedores simulados.
  Em `persisted-railway` com `NODE_ENV=production`, o cenário confirmou cotação
  sandbox, bloqueou frete de produção e rejeitou um vendedor real antes da
  reserva. Typecheck e Biome nos arquivos tocados passaram. A prova com as
  credenciais de teste dos provedores permanece pendente na homologação.

## Plano de ativação progressiva na Railway

Checklist manual da TTS 23.0. Use a validação local da TTS 22.0 como
referência. Registre o SHA, o ambiente, o responsável e a evidência de cada
aceite. A execução externa exige autorização para a janela de homologação.
As referências do roteiro anterior descrevem os procedimentos. O manifesto,
as variáveis e a ordem de ativação do release multicanal estão nesta seção.

### 1. Git

- [x] Conferir as alterações pendentes em Git e selecionar por caminho as
      alterações aprovadas para homologação. O conjunto inclui o código
      multicanal, os scripts, o manifesto das 23 migrações, o exemplo de
      ambiente e o pôster `public/images/collab-hero-poster.webp`.
- [ ] Revisar separadamente as alterações locais de Instagram, conteúdo,
      publicação e as mídias que aguardam revisão de direitos. A vitrine
      empacotada usa o pôster e dispensa as imagens antigas. As imagens
      legadas do catálogo demonstrativo seguem disponíveis fora desse pacote.
- [ ] Fixar na web e no worker o mesmo SHA de homologação, com o pôster e
      o manifesto.

### 2. Railway

- [ ] Preparar ambiente de homologação isolado com **web Next.js**, **worker
      Node.js**, **PostgreSQL 18 primário privado** e bucket S3 privado.
      Usar Node.js 24. Reservar HTTPS canônico para web e painel, manter o
      worker privado e desabilitar autodeploy. A borda deve admitir revisores,
      checagem de vida e callbacks previstos. [Ambientes Railway](https://docs.railway.com/environments) ·
      [Rede privada Railway](https://docs.railway.com/networking/private-networking/how-it-works)

| Serviço                      | Variáveis e valores a definir                                                                                                                                                                                                                                                                                                  |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Web e worker                 | `DATABASE_URL` aponta por referência privada para o mesmo banco e papel de aplicação no mesmo ambiente. Usar `CATALOG_DATA_SOURCE=persisted-railway` e o mesmo `COLLAB_RAILWAY_DATABASE_MARKER` em ambos. O host é `*.railway.internal`. As consultas ocorrem em runtime.                                                      |
| Web                          | `NODE_ENV=production`, `COLLAB_NEXT_DIST_DIR=.next-performance-build` no build e no start, `PORT` fornecido pela Railway, `BETTER_AUTH_URL` na origem HTTPS e `BETTER_AUTH_SECRET` exclusivo. Começar com `AUTH_PUBLIC_SIGNUP_ENABLED=false` e `AUTH_EMAIL_PROVIDER=disabled`.                                                 |
| Web e worker TikTok          | `TIKTOK_SHOP_ENVIRONMENT=sandbox`, `TIKTOK_SHOP_SHOP_ID`, `TIKTOK_SHOP_APP_KEY`, `TIKTOK_SHOP_APP_SECRET`, `TIKTOK_SHOP_SERVICE_ID`, `TIKTOK_SHOP_REDIRECT_URI`, `TIKTOK_SHOP_CREDENTIALS_KEY` e a mesma `BETTER_AUTH_URL`. As oito flags TikTok da seção de ativação começam em `false`.                                      |
| Web com mídia privada        | `MEDIA_STORAGE_MODE` no modo remoto do ambiente, `MEDIA_S3_ENDPOINT` HTTPS, `MEDIA_S3_REGION`, `MEDIA_S3_BUCKET`, `MEDIA_S3_ACCESS_KEY_ID`, `MEDIA_S3_SECRET_ACCESS_KEY` e `MEDIA_S3_FORCE_PATH_STYLE` conforme o provedor. Restringir a credencial ao bucket dedicado.                                                        |
| Worker de avisos             | `ADMIN_NOTIFICATIONS_ENABLED` começa em `false`. Preparar `ADMIN_NOTIFICATIONS_FROM`, `ADMIN_NOTIFICATIONS_REPLY_TO`, `ADMIN_NOTIFICATIONS_RECIPIENT_1`, `ADMIN_NOTIFICATIONS_RECIPIENT_2` e `RESEND_API_KEY` para teste com remetente verificado. Manter `ADMIN_WHATSAPP_ENABLED=false` nesta rodada.                         |
| Web e worker, fase logística | `TIKTOK_SHOP_LOGISTICS_CONFIRMATION` e `TIKTOK_SHOP_MELHOR_ENVIO_AUTHORIZATION` ficam vazias até comprovação aplicável no Seller Center.                                                                                                                                                                                       |
| Checkout do site             | Começar com `MERCADO_PAGO_CHECKOUT_ENABLED=false`. Para a prova autorizada, usar `MERCADO_PAGO_ENVIRONMENT=test` e `MELHOR_ENVIO_ENVIRONMENT=sandbox` com banco e credenciais próprios de `homologacao`. [Configuração da TTS 24.1](#tts-241--checkout-de-teste-em-runtime-otimizado) · [Exemplo do ambiente](../.env.example) |

- [ ] Fazer preflight somente leitura no projeto, ambiente, serviço, cluster,
      banco e papel esperados. Usar perfil privado com
      `psql -X -v ON_ERROR_STOP=1`. Confirmar PostgreSQL 18 gravável, banco,
      usuário e comentário do banco. O proprietário registra o comentário em
      janela autorizada. Ele deve coincidir com `COLLAB_RAILWAY_DATABASE_MARKER`
      e ter o formato `COLLAB_RAILWAY_<SUFIXO>`, com 3 a 64 letras maiúsculas,
      dígitos ou sublinhados no sufixo. Conceder ao papel da aplicação `USAGE`
      no schema `public`, `SELECT` em `public.collab_schema_migrations` e as
      permissões de dados necessárias. Reservar DDL para o operador.
      [Preflight do roteiro existente](database-migrations.md#homologação--estado-confirmado)
- [ ] Comparar IDs e checksums do ledger com o [manifesto do release](../drizzle/manifest.json),
      de `0000` a `0022`. `npm run db:migrations:plan` é a consulta offline
      validada na TTS 22.0. Lacuna, entrada desconhecida, checksum diferente
      ou schema populado com ledger ausente bloqueiam a aplicação. Fazer
      backup custom com ferramentas PostgreSQL 18, guardar hash e fingerprint
      fora do Git, verificar o índice e restaurar em clone descartável.
      Usar perfis privados distintos e confirmar a identidade do clone.

  ```sh
  pg_dump --format=custom --file="<arquivo-privado>" --dbname="service=<perfil-origem-verificado>"
  pg_restore --list "<arquivo-privado>"
  pg_restore --exit-on-error --single-transaction --dbname="service=<perfil-clone-verificado>" "<arquivo-privado>"
  ```

- [ ] Ensaiar no clone a sequência exata de pendências. Na janela autorizada,
      seguir o [runner da TTS 24.0](#tts-240--runner-de-migrações-de-homologação)
      e executar apenas as pendências aprovadas. Depois, conferir o ledger
      completo, `stock_balances`, o gatilho de reservas e a leitura por web e
      worker. Build e start ficam independentes da aplicação.

- [ ] Validar SKUs antes da venda. No painel, confirmar o cenário padrão
      validado `collab-pricing-v3` do produto e, quando houver preço próprio,
      o da variação. A consulta somente leitura destaca pendências dos SKUs
      ativos em produtos publicados. Corrigir pelo fluxo financeiro do painel
      e manter o SKU pendente fora da venda. Revisar também na prévia do TikTok
      os rascunhos escolhidos e o preço por canal. Preservar os snapshots de
      pedidos anteriores.

  ```sql
  BEGIN TRANSACTION READ ONLY;
  WITH skus AS (
    SELECT p.id AS product_id, p.slug, p.price_in_cents,
           v.id AS variation_id, v.sku, v.specific_price_in_cents
    FROM public.products p
    JOIN public.artists a ON a.id = p.artist_id AND a.is_active
    JOIN public.product_variations v ON v.product_id = p.id AND v.is_active
    WHERE p.publication_status = 'published' AND p.published_at IS NOT NULL
  )
  SELECT s.slug, s.sku, t.nivel
  FROM skus s
  CROSS JOIN LATERAL (
    VALUES ('produto', s.product_id, NULL::uuid, s.price_in_cents),
           ('variação', NULL::uuid, s.variation_id, s.specific_price_in_cents)
  ) AS t(nivel, product_id, variation_id, preco)
  WHERE (t.nivel = 'produto' OR t.preco IS NOT NULL)
    AND (COALESCE(t.preco, 0) <= 0 OR NOT EXISTS (
      SELECT 1
      FROM public.product_financial_costs c
      JOIN public.product_pricing_scenarios f ON f.cost_id = c.id
      WHERE (c.product_id = t.product_id OR c.variation_id = t.variation_id)
        AND f.status = 'validated' AND f.is_default
        AND f.calculation_version = 'collab-pricing-v3'
        AND f.final_merchandise_price_in_cents = t.preco
    ))
  ORDER BY s.slug, s.sku, t.nivel;
  ROLLBACK;
  ```

- [ ] Provisionar a primeira conta ADMIN com
      `npm run homologacao:admin:create -- --apply` na janela autorizada.
      O mesmo e-mail de outro ambiente pode ser informado com senha exclusiva.
      A criação exige tabela de usuários vazia e grava uma conta independente.
      O teste em dois bancos descartáveis confirmou o isolamento de credenciais
      e sessões, a rejeição de alvo incorreto e a proteção contra concorrência.
      Iniciar a web com os comandos abaixo e configurar a checagem de vida em
      `GET /politica-de-privacidade`. Confirmar separadamente sessão ADMIN,
      conexão ao banco e mídia privada. [Provisionamento no roteiro existente](homologacao-railway.md#sequência-operacional-autorizável)

  ```sh
  npm ci --include=dev
  npm run build
  npm run start -- --hostname 0.0.0.0
  ```

- [ ] Preparar o worker com `scripts/`, `src/` e dependências do mesmo SHA.
      Com TikTok conectado, usar uma réplica. Rodar a execução pontual antes
      de iniciar o serviço contínuo. Um único serviço autorizado usa
      `--send`. Quando o worker TikTok for também o remetente aprovado,
      iniciar com `npm run notifications:process -- --tiktok-shop --send --watch`.
      Se houver worker de avisos do site, concentrar nele o envio aprovado e
      rodar o worker TikTok sem `--send`.
      [Serviços Railway](https://docs.railway.com/services)

  ```sh
  npm run notifications:process -- --tiktok-shop
  npm run notifications:process -- --tiktok-shop --watch
  ```

### 3. TikTok Shop Partner Center

- [ ] Criar ou revisar o app da COLLAB para vendedor local BR. Para acesso à
      própria loja, seguir o fluxo de `Custom app` de seller developer
      quando a conta for elegível. Preencher os dados, confirmar a
      qualificação e cumprir as revisões exigidas no painel. Criar ou associar
      a **Development Shop BR** e vincular o comprador de teste.
      [Tipos de desenvolvedor](https://partner.tiktokshop.com/docv2/page/tts-developer-types) ·
      [Revisão do app](https://partner.tiktokshop.com/docv2/page/app-review-process) ·
      [Development Shops](https://partner.tiktokshop.com/docv2/page/64f199a2dc7f3e028d383538)
- [ ] Obter App Key, App Secret e `service_id` do link oficial de autorização
      do vendedor. Usar o ID exato em `TIKTOK_SHOP_SHOP_ID`. Gerar a
      `TIKTOK_SHOP_CREDENTIALS_KEY` com 32 bytes aleatórios em Base64, única
      por ambiente e igual na web e no worker. Guardar os valores no
      gerenciador de segredos. Os tokens da autorização ficam criptografados
      no servidor. [Configuração de autorização](#configuração-para-homologar)
- [ ] Em **Manage API**, aprovar `seller.authorization.info` e
      `seller.product.basic` para a primeira leitura. Acrescentar por fase
      `seller.order.info`, `seller.return_refund.basic`, `seller.finance.info`,
      `seller.product.write` e, para logística, `seller.logistics` e
      `seller.fulfillment.basic`. Avançar só com a permissão disponível para
      o app e a loja. [Permissões e aplicabilidade](https://partner.tiktokshop.com/docv2/page/65b351ac03c3ad02e475933c)
- [ ] Cadastrar `https://<host-do-admin>/api/tiktok-shop/callback` como
      **Redirect URL**, idêntica a `TIKTOK_SHOP_REDIRECT_URI` e na origem de
      `BETTER_AUTH_URL`. Registrar `https://<host-do-admin>/api/webhooks/tiktok-shop`
      como listener. Preservar corpo bruto e header `Authorization` no POST.
      Excluir parâmetros do callback e credenciais dos logs. Após iniciar o
      worker, assinar vencimento, revogação, status de produto e categoria.
      Acrescentar `ORDER_STATUS_CHANGE`, cancelamentos, devoluções e
      **Inventory Changed by Shop** nas fases correspondentes, conforme
      disponibilidade. [Webhooks oficiais](https://partner.tiktokshop.com/docv2/page/64f1997e93f5dc028e357341)

### 4. Seller Center

- [ ] Na loja BR correta, confirmar que a conta responsável pode autorizar o
      app na fase 1. Conferir armazém ativo e ID,
      endereços de coleta e devolução, modalidade, transportadoras e dados
      fiscais. Registrar a modalidade em `TIKTOK_SHOP_LOGISTICS_CONFIRMATION`
      conforme o contrato existente. Validar a NF-e e a etiqueta oficial
      quando a modalidade for TikTok Shipping. No Seller Shipping, confirmar
      a transportadora do pacote. Preencher `TIKTOK_SHOP_MELHOR_ENVIO_AUTHORIZATION`
      só com evidência específica da conta. A falta de confirmação logística
      ou da NF-e exigida bloqueia o despacho. [Logística de saída](#logística-de-saída) ·
      [Envio BR](https://seller-br.tiktok.com/university/essay?identity=1&knowledge_id=5235393046546177) ·
      [Fluxo fiscal BR](https://partner.tiktokshop.com/docv2/page/br-market-updated-api-workflow-to-support-order-invoice-and-warehouse)
- [ ] Confirmar a aba **Finanças → Demonstração** e a exportação. Separar um
      extrato liquidado por pedido e SKU, incluindo descontos, comissões,
      taxas, afiliados, frete, tributos, ajustes e reembolsos. Comparar por ID
      com a API. Se a Development Shop BR não oferecer extrato liquidado,
      deixar o aceite financeiro pendente. Cancelamentos e solicitações de
      reembolso são operados no Seller Center.
      [Demonstrativo financeiro](https://seller-br.tiktok.com/university/essay?knowledge_id=22854025807617)

### 5. Ativação

- [ ] Com o ledger completo, validar a web e o worker em `persisted-railway`.
      Um SKU publicado deve ter a mesma identidade no painel, na vitrine e
      no mapeamento TikTok. Conferir mídia pública elegível e rascunho
      protegido. Validar o checkout externo do site com as credenciais de
      teste da TTS 24.1. A validação TikTok pode avançar com o checkout do site
      desligado.

As flags abaixo começam em `false`. Habilite `true` na ordem indicada,
nos serviços que executam cada fase. Faça as chamadas na Development Shop
BR, com o comprador, os pedidos e os anúncios de teste.

| Ordem | Flag exata                           | Aceite antes de avançar                                                                                                                                                                                                                                                                                                              |
| ----- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1     | `TIKTOK_SHOP_ENABLED`                | Em `/admin/tiktok-shop`, conectar com sessão ADMIN e conferir ID, região BR e sandbox. Confirmar status e renovação ou reconexão sem expor tokens. Confirmar que o `state` usado é rejeitado.                                                                                                                                        |
| 2     | `TIKTOK_SHOP_RECONCILIATION_ENABLED` | Worker ativo e primeira leitura de catálogo e autorização. Vincular anúncio existente e conferir categoria, IDs de SKU e divergências. Reentrega gera um evento persistido, assinatura inválida retorna 401 e o aceite 200 ocorre após gravação.                                                                                     |
| 3     | `TIKTOK_SHOP_ORDER_IMPORT_ENABLED`   | Após mapear SKUs e assinar pedidos, gerar pedido de teste e confirmar importação única com reserva e origem TikTok. Conferir recuperação de evento ausente e janela inicial de sete dias. Planejar os pedidos anteriores separadamente. O pagamento fica no marketplace.                                                             |
| 4     | `TIKTOK_SHOP_AFTER_SALES_ENABLED`    | Assinar cancelamentos e devoluções. Tratar um caso parcial no Seller Center e confirmar efeito financeiro e reposição única conforme a mercadoria recebida.                                                                                                                                                                          |
| 5     | `TIKTOK_SHOP_FINANCE_ENABLED`        | Comparar extrato liquidado com a API e o financeiro. Confirmar `collab-pricing-v3`, os 60% do artista, a dedução única e igual dos encargos entre as gestoras e o bloqueio de margem negativa. Com remetente verificado e destinatários de teste, habilitar `ADMIN_NOTIFICATIONS_ENABLED` no serviço designado e provar envio único. |
| 6     | `TIKTOK_SHOP_PUBLISH_ENABLED`        | Aprovar categoria, atributos, mídia e preço por SKU na prévia. Publicar um anúncio de teste com saldo inicial zero. Conferir status remoto e atualização manual de preço. Se a resposta for incerta, buscar e vincular o anúncio existente antes de repetir.                                                                         |
| 7     | `TIKTOK_SHOP_STOCK_SYNC_ENABLED`     | Conferir armazém, SKU, saldo remoto inicial e reservas. Testar lote pequeno, peça exclusiva, disputa pela última unidade, saldo remoto e retirada controlada do lote.                                                                                                                                                                |
| 8     | `TIKTOK_SHOP_LOGISTICS_ENABLED`      | Com modo confirmado e situação fiscal do pacote `NO_NEED` ou `INVOICE_UPLOADED`, validar consulta, etiqueta autorizada, transportadora, rastreio e despacho único. Conferir no Seller Center qualquer despacho de resposta incerta.                                                                                                  |

- [ ] Acompanhar HTTPS, último ciclo bem-sucedido do worker, expiração da
      autorização, cursores, idade das filas, HTTP 401/503, saldo e outbox.
      A página de privacidade indica vida da web. Monitorar banco, fila e
      credenciais separadamente. Correlacionar IDs e códigos de erro sem
      registrar segredos ou dados dos compradores. Pausar diante de três
      ciclos seguidos sem sucesso, pedidos prontos há mais de 15 minutos
      fora da carga inicial, risco de venda excedente ou despacho incerto.
- [ ] Para rollback, pausar o worker se houver escrita em curso e desligar
      a flag afetada na web e no worker. Preservar filas, cursores, chaves
      de idempotência, reservas e histórico financeiro. Manter a entrada
      autenticada de webhooks durante pausa parcial. Se houver credencial
      comprometida, desligar `TIKTOK_SHOP_ENABLED`, revogar ou rotacionar
      no Partner Center e registrar o intervalo a reconciliar. A flag
      mestre desligada faz o listener retornar 503.
- [ ] Reter a alocação local até conciliar pedidos e confirmar saldo e
      reservas remotos zerados no Seller Center pelo procedimento autorizado. Conferir anúncio, etiqueta,
      despacho ou notificação de resultado incerto antes de reenviar. Se
      precisar voltar o código, usar o SHA anterior compatível com o
      schema aplicado e revisar as flags. Restauração exige janela própria,
      backup validado e recuperação dos eventos posteriores. Retomar
      leitura e filas, reconciliar o intervalo e reabilitar escritas uma
      fase por vez. [Rollback Railway](https://docs.railway.com/deployments/reference)
