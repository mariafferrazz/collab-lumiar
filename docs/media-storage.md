# Armazenamento e gerenciamento de imagens

## Estado e limite desta etapa

A COLLAB possui uma implementação completa para receber, validar, processar,
armazenar e entregar imagens de produtos e artistas. O desenvolvimento usa um
serviço S3 compatível em Docker, privado e publicado somente em
`127.0.0.1:59000`. A homologação reutiliza o bucket privado `collab-media`.
Seu endpoint remoto exige HTTPS. Use os valores do provedor e o
[procedimento com mídia sintética](homologacao-railway.md#exercício-futuro-com-o-bucket-existente).

A migration `0003_collab_media_storage` está versionada e validada em
PostgreSQL 18 descartável. Em 25 de novembro de 2026, foi aplicada uma única vez
pelo runner protegido ao PostgreSQL local persistente, após backup custom,
restauração comparada, ensaio idempotente e autorização explícita. O backup
pós-migration também foi restaurado e teve ledger, autenticação, contagens e
inventário canônico comparados. A `0003` também consta do ledger completo da
homologação, conforme as evidências operacionais da Etapa 10.24.
`local:setup` continua aplicando automaticamente somente o baseline aprovado
`0000–0002`; ele reconhece a `0003` já registrada, mas nunca a aplica sozinho.

O backup, os inventários e a evidência permanecem em
`%LOCALAPPDATA%\COLLAB\local-recovery-evidence`, fora do Git e do OneDrive. Eles
contêm autenticação local e devem ser tratados como confidenciais; nomes e
checksums operacionais não são versionados.

## Arquitetura

```text
navegador ADMIN
  -> Route Handler autenticado e same-origin
  -> validação de tamanho, extensão, MIME, magic bytes e decodificação
  -> Sharp: orientação, remoção de metadados e variantes WebP
  -> adaptador S3 server-only
  -> bucket privado
  -> transação PostgreSQL: ativo + variantes + vínculo + estado ready

vitrine pública
  -> /media/public/:asset/:variant
  -> revalida produto publicado ou artista ativo
  -> lê objeto privado e entrega somente a variante autorizada
```

O navegador nunca recebe chave S3. Rascunhos usam
`/media/admin/:asset/:variant`, que revalida sessão `ADMIN` em cada requisição e
envia `Cache-Control: private, no-store`. O proxy público nunca aceita uma
chave de objeto fornecida pelo cliente e devolve `404` se o vínculo não estiver
publicável.

## Serviço local

`compose.media-local.yml` fixa `adobe/s3mock:5.2.3`, release imutável da Adobe.
O S3Mock é somente um emulador de desenvolvimento/teste; não substitui um
serviço S3 operado em produção. A porta HTTPS e qualquer console não são
publicados. O volume `collab-local-media-data` é separado do PostgreSQL e
permanece após `local:stop`.

As credenciais aleatórias locais são geradas em
`%LOCALAPPDATA%\COLLAB\local-admin\local.env`, fora do Git e do OneDrive. Mesmo
que o emulador não imponha todos os controles de identidade do serviço real, a
aplicação usa o SDK S3 com credenciais e recusa, no modo local, qualquer endpoint
que não seja exatamente `http://127.0.0.1:59000`.

Com Docker Desktop aberto:

```powershell
npm run local:setup
npm run local:start
```

`local:stop` encerra somente os serviços da COLLAB e preserva os dois volumes.
`local:status` mostra separadamente PostgreSQL e armazenamento.

## Formatos, limites e variantes

- formatos aceitos: JPEG, PNG e WebP estáticos;
- bloqueados: SVG, GIF, AVIF não comprovado, arquivos animados e demais tipos;
- tamanho máximo: 12 MiB por arquivo;
- dimensões: entre 64 e 12.000 pixels por eixo;
- limite de decodificação: 40 megapixels;
- até 12 imagens ativas por produto;
- no máximo dois processamentos simultâneos por processo;
- produto: `admin_thumbnail`, `card`, `gallery` e `large`;
- artista: `admin_thumbnail` e `artist_profile` ou `presentation`.

O servidor compara extensão, `Content-Type` e assinatura binária, tenta
decodificar a imagem e recusa divergências. `rotate()` respeita a orientação
embutida; a saída WebP não reaplica EXIF, ICC, GPS ou outros metadados. O resize
usa `fit: inside` e não amplia arquivos pequenos. Transparência de PNG é
preservada na variante WebP.

Não foi aumentado o limite global de Server Actions. O upload é um Route Handler
Node.js com corpo binário limitado antes de `arrayBuffer()`, pois o limite padrão
de Server Actions não deve ser relaxado para toda a aplicação.

## Consistência e falhas

Cada upload exige chave de idempotência por usuário. O banco reserva um ativo em
`pending`, os objetos são enviados e somente uma transação final cria os
vínculos e muda o estado para `ready`. Uma repetição da mesma chave não cria um
segundo ativo.

- falha de armazenamento: o ativo fica `failed` e objetos já enviados são
  removidos por melhor esforço;
- falha na transação final: o ativo fica `orphaned` para reconciliação;
- substituição/remoção: o ativo antigo vira `delete_pending`, com retenção de
  sete dias; a exclusão física não ocorre dentro da requisição;
- concorrência: as alterações de capa, ordem e vínculo usam transação serializável
  e advisory lock por produto;
- publicação: trigger adiada exige mídia principal `ready` e variantes
  `card`, `gallery` e `large`.

Uma rotina operacional futura deverá inventariar `orphaned` e
`delete_pending`, conferir se ainda existe vínculo e remover objetos somente
depois da retenção. Essa rotina não deve apagar objetos desconhecidos
automaticamente.

## Tabelas da migration 0003

- `media_assets`: proprietário exclusivo (produto ou artista), estado, original,
  checksum, dimensões, idempotência, ator e retenção;
- `media_variants`: objetos processados, tipo, dimensões, tamanho e checksum;
- `product_media_links`: vínculo compatível com `product_images` existente;
- `artist_images`: papel `profile`/`presentation` e texto alternativo.

`product_images` e `artists.photo_path` permanecem compatíveis; nenhuma migration
anterior foi modificada. A `0003` não contém dados, credenciais nem operação
destrutiva.

## Variáveis server-only

O contrato vazio está em `.env.example`:

- `MEDIA_STORAGE_MODE`
- `MEDIA_S3_ENDPOINT`
- `MEDIA_S3_REGION`
- `MEDIA_S3_BUCKET`
- `MEDIA_S3_ACCESS_KEY_ID`
- `MEDIA_S3_SECRET_ACCESS_KEY`
- `MEDIA_S3_FORCE_PATH_STYLE`

Nenhuma delas utiliza `NEXT_PUBLIC_`. Valores de produção devem existir somente
no gerenciador seguro da hospedagem.

## Testes

```powershell
npm test
npm run test:integration:db
npm run test:integration:media
```

A suíte local cria imagens sintéticas em memória e cobre JPEG, PNG, WebP,
transparência, tipo divergente, SVG, arquivo corrompido, tamanho e dimensões. A
suíte PostgreSQL aplica todas as migrations em banco descartável, testa trigger
de publicação, concorrência e rollback. A suíte S3 usa projeto e volume
aleatórios, comprova upload/leitura/remoção/persistência após restart e remove o
ambiente no final.

## Runner local controlado

O runner específico nunca é chamado por `local:setup` ou `local:start`. Antes da
aplicação, seu preflight exigiu o banco local em `127.0.0.1:55432`, PostgreSQL
18, marcador e fingerprint do volume reconciliado, ledger canônico `0000–0002`,
backup custom íntegro e evidência de restauração/ensaio com menos de 24 horas:

```powershell
npm run db:migrations:plan:local-media
```

A aplicação usa `npm run db:migrate:local-media` e permanece bloqueada sem uma
autorização técnica vinculada ao checksum canônico da `0003`. A execução local
autorizada preservou transação, advisory lock, ledger, checksum e proteção contra
reaplicação. O alvo de ensaio aceita somente o clone descartável marcado; sua
autorização não é válida para o banco persistente.

## Preparação futura para Railway

Somente após autorização específica:

1. confirmar a oferta S3 compatível e a região do Railway Storage Bucket;
2. criar bucket privado sem acesso público e sem CORS amplo;
3. registrar endpoint, região, bucket e credenciais no secret manager do serviço;
4. gerar backup PostgreSQL novo e inventário de objetos antes da `0003`;
5. executar preflight e aplicar `0003` pelo runner controlado, nunca por `push`;
6. testar upload com um ativo autorizado, proxy privado, publicação e rollback;
7. configurar rotação, retenção, inventário, alerta de capacidade e backup dos
   objetos;
8. validar direitos de uso, consentimento e textos alternativos das fotografias.

Não reutilize credenciais locais, não torne o bucket público e não conecte a
aplicação local ao banco Railway para validar imagens.
