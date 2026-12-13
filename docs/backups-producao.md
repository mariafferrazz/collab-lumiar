# Backups de produção

O job de curto prazo roda na Railway, com PostgreSQL 18 privado por TLS
e leitura do bucket de mídia da produção. Guarda o dump custom, as mídias
e um manifesto SHA-256 no repositório Restic criptografado no bucket privado
`collab-production-backup` do Cloudflare R2. O Restic reaproveita os blocos
idênticos entre snapshots. A origem é relida a cada coleta, pois o bucket da
Railway não tem versionamento de objetos. O job exige todas as mídias prontas
referenciadas pelo mesmo snapshot PostgreSQL usado pelo `pg_dump`.
[Backups Railway](https://docs.railway.com/volumes/backups) ·
[Buckets Railway](https://docs.railway.com/storage-buckets) ·
[Retenção Restic](https://restic.readthedocs.io/en/stable/060_forget.html)

## Ativação

O serviço `collab-backup` está ativo na Railway Hobby com uma réplica,
sem domínio, volume persistente ou reinício automático. O cron
`0 6 * * *` foi configurado após restaurar o primeiro snapshot. A execução
inicial terminou às 13h30 de Brasília em 12/12/2026. No ensaio isolado,
`pg_restore` concluiu a recuperação do PostgreSQL 18 com 25 entradas no
ledger. Os 209 objetos extraídos do R2 passaram pela verificação SHA-256.
A mesma senha usada para a recuperação está no cofre DPAPI da conta
operadora em `LocalAppData`, fora da Railway, do Git e do OneDrive.

O Codex verifica diariamente às 04h30 os avisos de falha e a presença de
uma cópia concluída no dia. O alerta aparece neste dispositivo quando a
verificação detecta falha, ausência ou indisponibilidade da consulta. Esse
monitor depende do computador conectado. A agenda de backup da Railway
continua funcionando com o computador desligado.

O alerta por e-mail da Railway está em US$ 8 por ciclo, sem limite que
desligue serviços. O alerta `COLLAB R2` está em US$ 1 de gasto da conta
Cloudflare e não interrompe o uso.
[Alertas Railway](https://docs.railway.com/pricing/cost-control) ·
[Alertas Cloudflare](https://developers.cloudflare.com/billing/manage/budget-alerts/)

A agenda é `0 6 * * *` em UTC, às 03h de Brasília. O job elimina snapshots
fora de 30 dias depois de concluir uma cópia diária. Um erro de coleta
preserva as cópias anteriores. A Railway registra execução, mensagens
`started`, `snapshot-saved`, `success` ou `failure` e duração.
O repositório mantém a data e o ID do último snapshot concluído.
[Agenda Railway](https://docs.railway.com/cron-jobs)

Ative o serviço `collab-backup` somente em `production`, após aprovação do
custo variável. Use um arquivo limpo do SHA aprovado, sem domínio, volume,
healthcheck HTTP, autodeploy ou reinício automático após falha. Configure
uma réplica, a mesma região do PostgreSQL e o Dockerfile do job. A Web e
seu deployment seguem independentes. Faça o primeiro deploy com a agenda desligada e verifique
o resultado antes de adicionar a agenda.
[Dockerfile do serviço](https://docs.railway.com/builds/dockerfiles)

| Variável                                                                               | Configuração                                                                                   |
| -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `RAILWAY_DOCKERFILE_PATH`                                                              | `Dockerfile.backups`                                                                           |
| `COLLAB_RAILWAY_DATABASE_MARKER`                                                       | Referência ao marcador da Web de produção                                                      |
| `COLLAB_BACKUP_DATABASE_URL`                                                           | URL TLS privada com papel exclusivo `collab_backup_production`                                 |
| `MEDIA_S3_ENDPOINT`, `MEDIA_S3_REGION`, `MEDIA_S3_BUCKET`, `MEDIA_S3_FORCE_PATH_STYLE` | Configuração atual do bucket de mídia de produção                                              |
| `MEDIA_S3_ACCESS_KEY_ID`, `MEDIA_S3_SECRET_ACCESS_KEY`                                 | Credenciais de leitura da origem quando oferecidas pelo provedor                               |
| `COLLAB_BACKUP_REPOSITORY`                                                             | `s3:https://<account-id>.r2.cloudflarestorage.com/collab-production-backup`                    |
| `COLLAB_BACKUP_S3_ACCESS_KEY_ID`, `COLLAB_BACKUP_S3_SECRET_ACCESS_KEY`                 | Token S3 R2 restrito ao bucket de backup, com leitura, escrita e exclusão para retenção        |
| `COLLAB_BACKUP_PASSWORD`                                                               | Senha aleatória de pelo menos 32 caracteres, guardada também fora da Railway num cofre privado |

Mantenha o bucket R2 Standard privado, sem endpoint público e sem expiração
por objeto. O Restic é responsável pela retenção dos blocos compartilhados.
Inicialize o repositório uma vez com `restic init`, com credenciais fornecidas
somente por ambiente privado. Para a CLI Restic, use RESTIC_REPOSITORY, RESTIC_PASSWORD, AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY e AWS_DEFAULT_REGION=auto com os valores de backup acima. Para o login do PostgreSQL, conceda somente
`CONNECT` ao banco, `USAGE` aos schemas da aplicação e `SELECT` nas
tabelas e sequências, incluindo ledger e permissões padrão de leitura para
objetos futuros, por papel proprietário. Valide as permissões efetivas
antes de habilitar a agenda. Nenhum segredo deve aparecer em argumentos,
arquivos versionados ou logs.
[Tokens R2](https://developers.cloudflare.com/r2/api/tokens/)

A Railway cobra CPU, RAM e tráfego quando o job roda. Como referência, 5
minutos ao dia usando 1 vCPU e 1 GB de RAM correspondem a cerca de
US$ 0,10 por mês de execução, além do tráfego. O R2 Standard tem franquia
mensal de 10 GB-mês, 1 milhão de operações de classe A e 10 milhões de
classe B. Confira o consumo real após o primeiro teste e as demais cargas
da conta antes de presumir custo zero.
[Preços Railway](https://docs.railway.com/pricing/plans) ·
[Preços R2](https://developers.cloudflare.com/r2/pricing/)

## Operação e recuperação

Antes de migração ou operação destrutiva, pause as escritas da aplicação.
Dispare uma cópia extra e espere `success`. Registre ID e data do snapshot
na aprovação da janela. Restaure e valide em ambiente separado antes de
prosseguir. No runtime isolado com as mesmas guardas, `npm run
backup:production -- pre-change` identifica a cópia por tag e a retenção
da próxima execução diária também se aplica a ela.

```sh
railway cron run --project 0609ea19-1bcd-418e-8491-1864d27d11a7 --environment production --service collab-backup
railway cron list --project 0609ea19-1bcd-418e-8491-1864d27d11a7 --environment production --service collab-backup
npm run backup:production -- status
```

Execute `status` com acesso ao repositório privado. Ele retorna erro se
a última cópia tiver mais de 27 horas ou se nenhuma estiver disponível.
Examine os logs do job após falhas. Uma falha após `snapshot-saved`
indica que a cópia foi guardada e a limpeza precisa ser verificada.

1. Em ambiente isolado, use `restic snapshots` para escolher o ID aprovado.
   Use `restic restore <id> --verify --target <diretório-privado>`.
   Localize a pasta com `backup.json` e execute
   `npm run backup:production -- verify <pasta>` para verificar o dump e as mídias.
2. Em PostgreSQL 18 vazio e isolado, confirme destino e identidade.
   Com credenciais já no ambiente, use
   `pg_restore --exit-on-error --single-transaction --no-owner --no-privileges --dbname=<banco-isolado> <pasta>/database.dump`.
   Confira ledger, catálogo, estoque, contas, pedidos, configurações e vínculos.
3. Crie um bucket privado e vazio com nome `collab-restore-<sufixo>`.
   Configure privadamente `COLLAB_RESTORE_S3_ENDPOINT`,
   `COLLAB_RESTORE_S3_REGION`, `COLLAB_RESTORE_S3_BUCKET`,
   `COLLAB_RESTORE_S3_ACCESS_KEY_ID` e `COLLAB_RESTORE_S3_SECRET_ACCESS_KEY`.
   Execute `npm run backup:production -- restore-media <pasta>`. O runner
   preserva chaves e metadados e recusa o bucket original ou um destino ocupado.
4. Em recuperação real, mantenha o ambiente avariado intacto. Reponha papéis
   com privilégio mínimo, marcador, referências e segredos do cofre da
   operação antes de apontar a Web para o ambiente recuperado. As
   configurações persistidas estão no dump. Papéis globais e variáveis da
   Railway são recuperados separadamente pelo cofre e pelo checklist.
   Valide HTTPS, ADMIN, vitrine, ledger e mídia privada antes da troca
   autorizada. Reconcilie escritas posteriores ao snapshot.

O ensaio automatizado restaura somente PostgreSQL e S3 sintéticos. Confere
originais por SHA-256, dados depois do `pg_restore`, deduplicação de mídias,
remoção de snapshot antigo e guarda contra restauração sobre o bucket real.
