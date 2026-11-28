# Migrations da COLLAB

Esta pasta contém SQL versionado e imutável para revisão antes de alterações no
PostgreSQL. As migrations `0000_collab_catalog`, `0001_collab_auth` e
`0002_collab_financial_pricing` já foram aplicadas exclusivamente em
development pelo runner controlado.

## Estado atual

- `0000_collab_catalog.sql` define as oito tabelas do domínio, índices,
  constraints e triggers PL/pgSQL revisados;
- `0001_collab_auth.sql` prepara as quatro tabelas oficiais do Better Auth,
  índices e a FK UUID de endereços;
- `0002_collab_financial_pricing.sql` prepara políticas, encargos, custos,
  cenários e auditoria financeira; foi revisada antes da aplicação, validada em
  PostgreSQL 18 descartável e em clone de backup restaurado e aplicada somente
  em Railway development;
- `0003_collab_media_storage.sql` prepara ativos privados, variantes, vínculos,
  idempotência e proteção de publicação; foi validada em PostgreSQL 18
  descartável e aplicada pelo runner protegido somente ao banco local persistente,
  com backup anterior e posterior restaurados; permanece ausente da Railway;
- `0004_collab_orders.sql` prepara pedidos, snapshots, reservas de estoque,
  histórico e idempotência; foi aplicada somente ao PostgreSQL local após backup
  restaurado e ensaio descartável pelo runner separado `local-orders`;
- `0005_collab_mercado_pago.sql` prepara tentativas, webhooks e histórico de
  estados de pagamento; foi aplicada somente ao PostgreSQL local após backup,
  restauração e ensaio pelo runner separado `local-payments`, mantendo o checkout
  público desativado;
- `0006_collab_financial_operations.sql` prepara snapshots operacionais,
  conciliação auditável, obrigações e registros manuais de repasse; foi aplicada
  somente ao PostgreSQL local após backup, restauração e ensaio pelo runner
  separado `local-financial-operations`;
- `0007_collab_fiscal.sql` prepara configuração privada do emitente,
  classificação opcional de produtos, rascunhos de documentos e eventos
  fiscais auditáveis; foi aplicada somente ao PostgreSQL local com backup e
  restauração validados;
- `0008_collab_transactional_notifications.sql` instala a fila idempotente e
  as tentativas append-only. Foi aplicada somente ao PostgreSQL local
  persistente pelo runner próprio, após backup restaurado e ensaio em clone;
- `manifest.json` fixa ID, ordem e SHA-256 do arquivo SQL;
- não existem dados pessoais, seeds, URLs ou credenciais;
- não existe journal/snapshot do Drizzle Kit; o runner próprio mantém o ledger;
- `npm run db:migrations:check` valida ambiente local e checksum sem abrir
  conexão.
- o runner próprio usa o ledger `collab_schema_migrations`, separado do Drizzle
  Kit, e aceita somente um PostgreSQL descartável marcado.

O Drizzle Kit estável avaliado (`0.31.11`) não foi instalado porque sua árvore
produziu alertas moderados no `npm audit`. O candidato avaliado (`1.0.0-rc.5`)
exige `drizzle-orm >= 1.0.0-rc.5`, incompatível com a versão estável do projeto.
Não misture este SQL manual revisado com `drizzle-kit push` ou geração automática.

## Regras para arquivos futuros

1. Nunca altere o conteúdo de uma migration depois de aplicada.
2. Use ID crescente, nome único e registre o SHA-256 em `manifest.json`.
3. Não inclua DML de produção, dados pessoais, credenciais ou endpoints.
4. Revise dependências, locks, reversibilidade e compatibilidade antes de obter
   autorização.
5. Primeiro teste em PostgreSQL descartável restaurado de backup; depois use
   transação, advisory lock e ledger de checksums exclusivamente em
   `development`.
6. A adoção futura do Drizzle Kit exige uma decisão explícita de baseline; não
   crie dois históricos concorrentes.

O procedimento completo de backup, teste, aplicação e rollback futuro está no
`README.md` e em `docs/database-migrations.md`. A suíte deve ser executada em
PostgreSQL 18 isolado, cobrindo integridade, concorrência e rollback. Production
permanece fora de escopo.
