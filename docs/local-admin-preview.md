# Pré-visualização local do painel administrativo

Este ambiente existe apenas para acompanhar o desenvolvimento da COLLAB no
computador da proprietária. Ele usa PostgreSQL 18 no Docker, autenticação real
do Better Auth e dados persistentes exclusivamente locais. Não acessa Railway,
não envia e-mails e não publica a loja.

## O que fica no computador

- banco `collab_local_admin`, publicado somente em `127.0.0.1:55432`;
- volume Docker ativo `collab-local-admin-reconciled-data`;
- volume original `collab-local-admin-data` preservado somente para rollback;
- armazenamento S3 local em `127.0.0.1:59000`, com volume separado
  `collab-local-media-data`;
- configuração privada em
  `%LOCALAPPDATA%\COLLAB\local-admin\local.env`, fora do Git e do OneDrive;
- uma única conta `ADMIN`, criada interativamente pelo Better Auth;
- artistas, categorias, produtos e demais registros cadastrados manualmente.

O banco e o armazenamento descartáveis dos testes de integração são separados e
continuam sendo removidos ao final dos testes.

## Primeira utilização

### 1. Abrir o Docker Desktop

Abra o Docker Desktop pelo menu do Windows e espere a indicação de que o motor
está pronto. Não é necessário abrir portas nem ativar compartilhamento público.

### 2. Preparar o banco local

No terminal aberto na pasta do projeto, execute:

```powershell
npm run local:setup
```

O comando cria ou complementa a configuração privada sem sobrescrever valores,
inicia os Composes `collab-local-admin` e `collab-local-media`, confere
PostgreSQL 18 e S3 por loopback e aplica, em transação, somente as migrations
aprovadas `0000`, `0001` e `0002`. A `0003` já foi aplicada separadamente ao
banco local pelo runner protegido. Repetir o comando é seguro: o ledger impede
reaplicação, e o fluxo normal reconhece a `0003` sem tentar aplicá-la.

### 3. Criar a administradora local

Execute uma única vez:

```powershell
npm run local:admin:create
```

Informe nome e e-mail no terminal. A senha é solicitada duas vezes sem aparecer
na tela ou no histórico do shell. O provisionador usa
`auth.api.createUser()` da versão Better Auth instalada, cria o hash oficial,
define `ADMIN`, marca a conta local como verificada e testa login e logout. Ele
não envia e-mail e recusa uma segunda conta administrativa.

Não use senha de Railway, e-mail corporativo de terceiros ou qualquer
credencial reutilizada. Esses dados servem somente para este computador.

### 4. Iniciar a aplicação

```powershell
npm run local:start
```

Mantenha esse terminal aberto. O Next.js escuta exclusivamente em `127.0.0.1` e
atualiza a interface durante alterações no código. Um supervisor privado cria
uma identidade nova para essa execução, confirma a identidade do PostgreSQL e
só então solicita `/entrar` e `/` por loopback. Espere a mensagem
`DESENVOLVIMENTO LOCAL pronto` antes de abrir o navegador.

Executar `local:start` outra vez não abre uma segunda instância: se o servidor
gerenciado estiver saudável, o comando informa que ele já está ativo. Uma
resposta HTTP qualquer na porta 3000 não é aceita como prova de saúde; o
endpoint interno precisa devolver a identidade exata da execução e confirmar o
banco local. O arquivo de controle e seu token aleatório ficam em
`%LOCALAPPDATA%\COLLAB\local-admin`, fora do Git e do OneDrive.

O mesmo comando seleciona `CATALOG_DATA_SOURCE=persisted-local` apenas no
processo local. A vitrine passa a ler o PostgreSQL em `127.0.0.1:55432`, depois
de conferir seu marcador e a versão principal 18. Variáveis da Railway são
removidas desse processo.

Abra [http://localhost:3000/entrar](http://localhost:3000/entrar), entre com a
conta local e acesse [http://localhost:3000/admin](http://localhost:3000/admin).

Use exatamente `localhost` no navegador. Embora o servidor escute apenas no
loopback `127.0.0.1`, o Better Auth considera `http://localhost:3000` a origem
canônica configurada. Abrir a página por `http://127.0.0.1:3000` faz a proteção
de origem recusar a operação com `403 / INVALID_ORIGIN`.

Em desenvolvimento, uma tentativa recusada registra no console do navegador
somente `code`, `status` e `statusText` do Better Auth. O diagnóstico nunca
inclui e-mail, senha, cookie ou token. Credencial inválida e e-mail não
verificado continuam exibindo a mesma mensagem pública para não permitir a
descoberta de contas.

Uma faixa vinho informa **DESENVOLVIMENTO LOCAL**. Se ela não aparecer, não
cadastre dados e encerre o servidor.

## Navegação do painel

- **Visão geral:** indicadores do catálogo local e pendências;
- **Artistas:** cadastro, edição e ativação;
- **Categorias:** hierarquia, busca, ordenação e filtros;
- **Produtos:** dados básicos, variações, imagens e logística;
- **Estoque:** atualização concorrente por produto e SKU;
- **Financeiro:** políticas, encargos e cenários de preço;
- **Sair da conta:** encerra a sessão Better Auth pelo menu administrativo.

Visitantes são enviados ao login. Contas `CUSTOMER` não acessam `/admin`, e
toda ação administrativa revalida a sessão no servidor.

## Cadastrar um produto de teste

1. Crie manualmente um artista com nome claramente demonstrativo.
2. Crie uma categoria de teste.
3. Em **Produtos**, escolha **Novo produto** e mantenha-o como rascunho.
4. Cadastre variação, estoque e logística na página do produto. O gerenciador de
   imagens está habilitado no ambiente local após a aplicação autorizada da
   `0003`; use somente arquivos de teste cuja utilização esteja autorizada.
5. Use **Ver prévia privada** para revisar o rascunho e suas pendências.
6. Informe o custo do artista e selecione apenas políticas e encargos que você
   cadastrou conscientemente no Financeiro.
7. Valide o cenário antes de tentar publicar. Não trate esses registros como
   vendas, receitas ou repasses reais.
8. Depois de publicar, confirme o produto em `/produtos`, no perfil do artista e
   na página da categoria. Arquivar ou voltar a rascunho remove o item da vitrine.

O sistema não cria produtos, taxas, tributos ou vendas fictícias
automaticamente.

### Se o guard indicar migration modificada

Interrompa a inicialização. Não edite o ledger, não reaplique o SQL e não apague
o volume para superar a mensagem. Compare o checksum registrado com o manifesto,
confirme a origem da divergência e prepare backup antes de qualquer correção. A
reconciliação do banco local exige autorização específica, mesmo quando os
objetos aparentarem compatibilidade. O diagnóstico atual e o plano de
recuperação estão em
[Reconciliação do PostgreSQL local](local-database-reconciliation.md).

A divergência identificada em novembro de 2026 foi recuperada em um volume novo
e o Compose usa o banco reconciliado por padrão. A conta `ADMIN` foi preservada;
não execute `local:admin:create` novamente.

## Acessar o Financeiro

Neste fluxo, a migration `0002_collab_financial_pricing` é aplicada somente no
banco local; o comando não acessa nem modifica ambientes remotos. Acesse
`/admin/financeiro` para cadastrar política, taxa e regra tributária de
desenvolvimento. As fórmulas comerciais permanecem as descritas em
[Modelo financeiro](financial-model.md); nenhuma alíquota real é presumida.

## Ver alterações feitas no código

Com `npm run local:start` ativo, o Next.js usa atualização rápida. Depois que o
Codex salvar uma mudança, aguarde a recompilação indicada no terminal e atualize
o navegador se a tela não mudar automaticamente. Dados cadastrados permanecem
no volume Docker.

`npm run build` e `npm run typecheck` usam diretórios
`.next-performance-*`, separados do `.next` do servidor de desenvolvimento.
Por isso as validações podem ser executadas com o site ativo sem substituir o
lock, os tipos ou os artefatos usados pela sessão local. Os testes de integração
continuam usando um PostgreSQL descartável e nunca o volume persistente.

## Diagnosticar servidor e porta

Execute:

```powershell
npm run local:status
```

O resultado distingue:

- instância gerenciada saudável, com PID e horário de início;
- site inativo e porta 3000 livre;
- instância da COLLAB iniciada fora do supervisor, como `npm run dev`;
- outro projeto ocupando a porta 3000;
- controle ou lock inconsistente.

O supervisor confere porta, processo, diretório do projeto, canal privado e
identidade HTTP. Ele nunca usa `taskkill /IM`, nunca encerra todos os processos
Node.js e não finaliza um processo desconhecido. Se outro terminal iniciou o
servidor, use `Ctrl+C` naquele terminal.

### Causa da instabilidade anterior

O fluxo antigo verificava somente se a porta estava livre antes de iniciar,
pré-aquecia as páginas sem identificar quem respondia e deixava o encerramento
do Next.js separado de `local:stop`. Assim, um servidor antigo ou uma corrida de
inicialização podia responder na porta 3000 enquanto outra execução encontrava
o lock de `.next/dev`. O build e o typecheck também compartilhavam `.next` com
o desenvolvimento. A conta Better Auth, seu hash e `emailVerified` não eram a
causa; a falha estava no ciclo de vida dos processos e artefatos.

## Encerrar com segurança

Em qualquer segundo terminal aberto na pasta do projeto, execute:

```powershell
npm run local:stop
```

O comando autentica-se no canal privado da instância gerenciada, solicita um
encerramento gracioso somente ao Next.js da COLLAB, espera a porta 3000 ficar
livre e então encerra apenas o Compose `collab-local-admin`. Os volumes, a conta
ADMIN, as sessões e todos os cadastros são preservados. Ele não desliga outros
contêineres nem processos do computador.

Para consultar o estado:

```powershell
npm run local:status
```

Se a instância terminar inesperadamente e não houver listener nem processo da
COLLAB, recupere somente os arquivos de controle obsoletos:

```powershell
npm run local:recover
```

Esse comando se recusa a agir enquanto existir processo ou listener. Quando é
seguro, ele arquiva controles e locks antigos; não mata processos, não remove
volumes e não altera o banco. Depois execute `npm run local:start` novamente.

Para auditar em transação somente leitura o PostgreSQL, o ledger e a integridade
agregada da conta administrativa, use:

```powershell
npm run local:verify
```

## Recuperar o acesso local

Se a senha for perdida, não altere hashes e não promova usuários por SQL. Como
este ambiente contém somente dados de desenvolvimento, o procedimento
autorizado é limpar o volume local e provisionar novamente:

```powershell
npm run local:reset
```

O comando só remove dados depois que a frase exata de confirmação for digitada.
Depois, repita `local:setup` e `local:admin:create`. Essa limpeza é irreversível
para os cadastros locais e nunca deve ser executada sem confirmação da
proprietária.

## Como o isolamento é garantido

- endpoint fixo `127.0.0.1:55432`, banco e usuário com nomes locais exclusivos;
- endpoint S3 fixo `127.0.0.1:59000`, bucket privado e volume independente;
- marcador interno `COLLAB_LOCAL_DEVELOPMENT_DATABASE`;
- PostgreSQL principal obrigatoriamente na versão 18;
- manifesto SHA-256, transação, advisory lock e ledger de migrations;
- processo local remove variáveis Railway e integrações externas do ambiente;
- cadastro público e transporte de e-mail permanecem desabilitados;
- Next.js vinculado a `127.0.0.1`, sem túnel público;
- uma única instância web identificada e encerramento gracioso autenticado;
- build e typecheck isolados do `.next` usado pelo desenvolvimento;
- nenhum comando Railway, deploy, commit ou push integra essa rotina.

Se qualquer host, porta, identidade, versão ou marcador divergir, a preparação
falha antes de gravar dados.

Detalhes de formatos, variantes, falhas e preparação futura estão em
[Armazenamento e gerenciamento de imagens](media-storage.md).
