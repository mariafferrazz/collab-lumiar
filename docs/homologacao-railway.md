# Homologação da COLLAB na Railway

Plano local da Etapa 2.16.1. Referência verificada no Git local de
`mariafferrazz/collab-lumiar`, branch `main`, SHA
`b16daf7b6715811a4ddba7ae35da0dbbf49a04ab`. O estado do banco de homologação
será descoberto no preflight autorizado. A validação anterior de `0000–0008`
em PostgreSQL descartável serve como referência técnica.

## Arquitetura mínima

- Ambiente dedicado de homologação, com um serviço web Next.js, PostgreSQL 18
  privado e bucket S3 compatível privado e exclusivo. Separe volumes, bancos,
  usuários, políticas de acesso, credenciais e backups de todos os demais
  ambientes. A aplicação deve receber somente a conexão interna desse banco.
- Use uma URL HTTPS canônica exclusiva. Restrinja o acesso aos revisores
  autorizados na borda e mantenha as verificações de sessão e papel do Better
  Auth. Planeje a exceção de healthcheck apenas para a rota de liveness, se
  necessária. Use `X-Robots-Tag: noindex` no host de homologação se a borda
  oferecer esse controle e preserve o `noindex` e os avisos das páginas legais.
- Comece com `CATALOG_DATA_SOURCE` em modo `demo`. A vitrine já identifica
  suas peças demonstrativas. Confirme os avisos nas telas e use registros
  explicitamente marcados como teste no painel. Cadastros feitos no banco
  de homologação ficam acessíveis no ADMIN e na prévia privada de rascunho.
  A vitrine demonstrativa continuará a usar suas próprias fixtures.
- Fixe o artefato ou a origem de cada release por SHA. Desabilite autodeploy
  e use uma publicação manual. Guarde o SHA, a identificação do artefato e
  a revisão da configuração usada em cada publicação.

## Build, inicialização e configuração

Use Node.js **24**, já usado no CI, e o lockfile do repositório. A etapa de
build precisa das dependências de desenvolvimento, incluindo TypeScript e
Tailwind. Em uma futura janela autorizada, execute no serviço web:

```sh
npm ci --include=dev
npm run build
npm run start -- --hostname 0.0.0.0
```

`npm run build` usa `.next-performance-build` por padrão. Defina
`COLLAB_NEXT_DIST_DIR` para esse diretório tanto no build quanto no start
e inclua a saída no artefato. O Next usa a porta entregue por `PORT` em
runtime. Use o modo otimizado do Next (`NODE_ENV` de produção). Garanta
que as variáveis exigidas no build estejam disponíveis também em runtime.
Build e start devem rodar somente a aplicação, sem comandos de migration,
setup local, provisionamento de contas ou envio de e-mails.

Configure o healthcheck HTTP em `GET /politica-de-privacidade`, com resposta
200. Ele comprova que o Next responde. Valide separadamente o banco, a sessão e
o bucket nos smoke tests. `/api/local-health` tem guarda de loopback e marcador
do PostgreSQL local e retorna 404 fora desse contexto.

| Uso                                         | Nomes                                                                                                                                                                                                                                                                  |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Serviço web e banco                         | `PORT`, `NODE_ENV`, `COLLAB_NEXT_DIST_DIR`, `DATABASE_URL`, `CATALOG_DATA_SOURCE`                                                                                                                                                                                      |
| Rótulo de ambiente opcional                 | `DATABASE_ENVIRONMENT`                                                                                                                                                                                                                                                 |
| Better Auth                                 | `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`                                                                                                                                                                                                                                |
| Bloqueios a definir explicitamente          | `AUTH_PUBLIC_SIGNUP_ENABLED`, `AUTH_EMAIL_PROVIDER`, `MERCADO_PAGO_CHECKOUT_ENABLED`                                                                                                                                                                                   |
| Bucket remoto privado                       | `MEDIA_STORAGE_MODE`, `MEDIA_S3_ENDPOINT`, `MEDIA_S3_REGION`, `MEDIA_S3_BUCKET`, `MEDIA_S3_ACCESS_KEY_ID`, `MEDIA_S3_SECRET_ACCESS_KEY`, `MEDIA_S3_FORCE_PATH_STYLE`                                                                                                   |
| Mercado Pago, manter sem configuração       | `MERCADO_PAGO_ENVIRONMENT`, `MERCADO_PAGO_RETURN_BASE_URL`, `MERCADO_PAGO_COLLECTOR_ID`, `MERCADO_PAGO_ACCESS_TOKEN`, `MERCADO_PAGO_WEBHOOK_SECRET`                                                                                                                    |
| Melhor Envio, manter sem configuração       | `MELHOR_ENVIO_ENVIRONMENT`, `MELHOR_ENVIO_ORIGIN_POSTAL_CODE`, `MELHOR_ENVIO_APP_NAME`, `MELHOR_ENVIO_TECHNICAL_EMAIL`, `MELHOR_ENVIO_REDIRECT_URI`, `MELHOR_ENVIO_CLIENT_ID`, `MELHOR_ENVIO_CLIENT_SECRET`, `MELHOR_ENVIO_ACCESS_TOKEN`, `MELHOR_ENVIO_REFRESH_TOKEN` |
| Resend e Instagram, manter sem configuração | `AUTH_EMAIL_FROM`, `RESEND_API_KEY`, `INSTAGRAM_USER_ID`, `INSTAGRAM_ACCESS_TOKEN`                                                                                                                                                                                     |

Mantenha os valores privados no gerenciador do serviço web, com segredos
exclusivos e sem referências a variáveis de outro ambiente. `DATABASE_ENVIRONMENT`
é um rótulo e a identidade do banco exige verificação independente. Reserve
variáveis de runners, evidências e credenciais de DDL para o processo de
operação autorizado, fora do serviço web. Use uma credencial de aplicação
com acesso aos dados necessários, sem propriedade do schema nem permissões
de DDL, e credenciais distintas para o operador de migrations.

O Better Auth usa `BETTER_AUTH_URL` como origem confiável. Informe somente a
origem HTTPS canônica, sem caminho, query ou fragmento. Gere um
`BETTER_AUTH_SECRET` aleatório exclusivo, com no mínimo 32 caracteres.
Mantenha cookies `Secure`, `HttpOnly` e `SameSite=Lax`. A borda deve preservar
o host e protocolo externos e controlar os cabeçalhos encaminhados,
inclusive `X-Forwarded-For`, usado para limitar tentativas. Valide no
navegador o redirecionamento de login, o envio do cookie e as verificações
de mesma origem do upload e das mutações.

## Preflight, backup e migrations

O manifesto local cobre `0000–0008`. O SHA-256 do conjunto, após validação
dos arquivos SQL pelo verificador do repositório, é
`56d8658b2a2cc19f1a45e8418c2df60a10084bf8f5cf14c6453bc3d29b2567f6`.
O plano local `npm run db:migrations:plan` é offline. A autorização de
`development` que ele exibe é específica daquele ambiente.

1. **Após autorização de leitura**, confira projeto, ambiente, ID do serviço
   PostgreSQL, rede privada, nome de banco e papel de conexão. Confirme a
   versão principal 18 e registre uma impressão digital do cluster e do
   banco. Quando permitido ao operador, use o identificador de
   `pg_control_system()` como parte da identidade, sem elevar a credencial
   da aplicação. Use um canal privado autenticado e confirme a identidade no
   próprio banco antes de confiar nas variáveis da plataforma.
2. Em uma sessão `psql -X -v ON_ERROR_STOP=1`, usando perfil privado de
   conexão e transação somente leitura, verifique a presença do ledger.
   Compare cada ID e SHA-256 com `drizzle/manifest.json`.
   Inspecione o catálogo de tabelas, índices, funções, triggers e tipos
   comparando com um clone controlado. Ledger ausente só indica baseline
   pendente se o schema da aplicação estiver vazio. Pare diante de lacunas,
   objetos sem registro, IDs desconhecidos ou divergência de checksum.

   ```sql
   BEGIN TRANSACTION READ ONLY;
   SELECT current_database(), current_user, current_setting('server_version_num');
   SELECT to_regclass('public.collab_schema_migrations') IS NOT NULL AS ledger_existe \gset
   \if :ledger_existe
   SELECT migration_id, btrim(checksum_sha256)
   FROM public.collab_schema_migrations ORDER BY migration_id;
   \endif
   ROLLBACK;
   ```

3. **Após autorização de backup**, gere `pg_dump --format=custom` com
   ferramentas PostgreSQL 18. Armazene o arquivo e as evidências em local
   privado e criptografado, fora do Git e de pastas sincronizadas. Registre
   fingerprint, horário, manifesto, ledger, inventário e SHA-256. Verifique
   o índice do arquivo com `pg_restore --list` e restaure com interrupção em
   erro em um PostgreSQL 18 descartável de homologação, separado da origem.
   Compare inventário, ledger e contagens consistentes e ensaie as migrations
   pendentes no clone. Refaça o backup validado se a origem mudar ou se a
   evidência tiver 24 horas ou mais.
4. **Após autorização específica de aplicação**, use um runner exclusivo de
   homologação. Ele precisa ser preparado e testado no clone antes da janela.
   Reutilize o manifesto e `scripts/lib/migration-executor.ts`, com guarda
   própria de destino. Vincule a aprovação ao SHA, destino, fingerprint,
   backup restaurado, manifesto e lista exata de pendências. Suspenda
   escritas, reconfirme identidade, schema e ledger sob o advisory lock,
   fixe o schema de trabalho e aplique somente a sequência autorizada em
   transação, com registro e checksum no ledger. Exija prefixo canônico
   completo e recuse reaplicação. Os runners local, descartável e
   `railway-development` têm alvos próprios e ficam fora desse procedimento.
5. Reabra uma sessão somente leitura para verificar o ledger `0000–0008`,
   checksums, zero pendências, objetos e restrições do clone, e preservação
   dos registros existentes. Consulte [o procedimento de backup e
restauração](database-migrations.md) para os controles de evidência,
   usando os perfis e alvos exclusivos que forem aprovados para homologação.

## Limites comerciais e bloqueios

| Área               | Condição de homologação                                                                                                                                                                                                                                                                                                 |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Checkout e webhook | Defina o checkout como falso, deixe o token e o segredo do webhook ausentes e não registre URL no provedor. O webhook tem guarda própria e o sinalizador do checkout por si só não bloqueia o recebimento. Um payload de formato aceito deve obter indisponibilidade por falta de configuração.                         |
| Cadastro e e-mail  | Defina cadastro público como falso e transporte de e-mail desabilitado. Deixe remetente e chave ausentes. Preserve a verificação de conta. A outbox pode registrar eventos sintéticos do banco após a migration `0008`; mantenha `notifications:process` fora do start, de cron e de workers, em especial com `--send`. |
| Frete              | Mantenha Melhor Envio sem configuração. O fluxo existente é de cotação, exige catálogo persistido local e aguarda autorização OAuth e armazenamento seguro para renovar tokens. Nenhuma contratação é necessária.                                                                                                       |
| Fiscal e repasses  | Mantenha o emissor desabilitado e sem certificado ou credenciais. O painel fiscal permite preparação interna. O financeiro registra evidências e não transfere dinheiro. Use apenas registros sintéticos identificados nos exercícios administrativos.                                                                  |
| Catálogo           | O modo `persisted-local` exige loopback, banco local e marcadores específicos. Para testar publicação do ADMIN na vitrine remota, será preciso um modo explícito de homologação com validação do destino e ensaio isolado, preservando o guard local. A primeira publicação demonstrativa pode usar o modo atual.       |

Os ambientes de teste do Mercado Pago e do Melhor Envio são recusados no
modo otimizado do Next pelas verificações atuais. Uma futura homologação
desses provedores exigirá separar a classificação do ambiente comercial de
`NODE_ENV` e validar credenciais sandbox específicas. Os testes existentes
com mocks continuam adequados ao escopo desta etapa.

O adaptador S3 aceita endpoint remoto. Use modo remoto explícito, separado
de `local-s3`, valide endpoint HTTPS, região, bucket e estilo de endereçamento
do provedor antes de liberar upload. O cliente não exige HTTPS para modos
remotos hoje. Valide essa condição no preflight e, se a configuração deixar
de ser controlada pelo operador, acrescente uma guarda estrita nesse ponto.
Conceda apenas as operações usadas pelo adaptador no bucket de homologação
(`HeadBucket`, `PutObject`, `GetObject` e `DeleteObject`). Bloqueie acesso
anônimo direto. Teste o processamento Sharp no artefato Linux com uma imagem
sintética, a leitura privada, a negação de acesso anônimo ao original e a
persistência após reinício.

O provisionador `local:admin:create` é exclusivo do ambiente local. Antes de
abrir o painel aos revisores, prepare e teste um procedimento de operador
exclusivo de homologação, com verificação de identidade e ledger, confirmação
para uma única conta inicial e chamada interna a `auth.api.createUser` pelo
Better Auth. Use uma identidade de teste aprovada pelo operador, com papel
`ADMIN` e verificação de e-mail registrada apenas nesse provisionamento.
Receba a senha sem eco e sem logs, deixe o Better Auth gerar o hash e entregue
o acesso por canal privado. Use a mesma abordagem autorizada para eventual
recuperação, com rotação de credencial e revogação de sessões. Preserve o
cadastro bloqueado e a verificação global, sem expor um endpoint de bootstrap.

## Sequência futura e checklist de aceite

A autorização desta etapa cobre o plano local. Cada operação externa abaixo
depende de autorização futura no escopo indicado.

- [ ] **Provisionar e configurar infraestrutura.** Criar o ambiente, serviço
      web, banco 18 isolado e reservar o bucket. Configurar a conexão privada,
      as variáveis do serviço e os bloqueios comerciais. Manter autodeploy
      desligado.
- [ ] **Validar banco.** Autorizar leitura, backup e ensaio. Revisar resultados
      e obter autorização separada para a lista exata de migrations. Confirmar
      identidade, ledger final e restauração comparada.
- [ ] **Validar armazenamento e HTTPS.** Configurar o bucket e suas permissões.
      Definir a URL HTTPS canônica e o controle de acesso dos revisores antes
      de liberar tráfego. Caso seja escolhido domínio próprio, aprovar o DNS
      separadamente.
- [ ] **Publicar e provisionar acesso.** Autorizar o deploy manual do SHA
      conferido. Após healthcheck 200, autorizar separadamente o
      provisionamento do primeiro ADMIN de teste e validar login e logout.
- [ ] **Executar smoke tests autorizados.** Abrir home, catálogo e políticas em
      HTTPS. Confirmar avisos demo, links e carrinho sem compra. Confirmar
      bloqueio de visitante e de CUSTOMER no ADMIN e rejeição de cadastro.
      Usar uma conta CUSTOMER sintética provisionada pelo operador para
      confirmar que o endpoint de checkout recusa a operação autenticada.
      Validar painel, lista de pedidos, financeiro, fiscal, histórico da fila,
      upload e prévia privada com registros de teste. Conferir ausência de
      chamadas comerciais, envios, cobranças, transferências e emissão.
- [ ] **Ensaiar rollback e liberar aos revisores.** Conferir compatibilidade
      da release anterior e testar seu retorno em clone com banco e mídia
      correspondentes. A homologação fica pronta com acesso HTTPS restrito,
      banco e bucket verificados, ledger íntegro, smoke tests aprovados e
      bloqueios comerciais mantidos em runtime.

## Rollback

Feche o acesso e suspenda escritas e jobs ao detectar falha. Se houver falha
antes do commit da migration, verifique o rollback transacional, o ledger e o
inventário antes de qualquer tentativa nova. Se a falha for só da aplicação,
republique manualmente o último artefato conhecido com a configuração privada
compatível com o schema atual. Na primeira implantação, volte ao estado de
serviço fechado caso não haja release anterior. Se houver falha após commit
de schema ou incompatibilidade, preserve o banco atual e as evidências, restaure
o backup validado em uma instância nova e valide o conjunto de banco e objetos
S3 correspondentes. A troca de conexão depende de aprovação separada. Repita
os smoke tests antes de reabrir o acesso.
