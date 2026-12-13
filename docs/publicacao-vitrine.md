# Publicação manual da vitrine COLLAB Lumiar

O procedimento de publicação abaixo é o registro histórico da vitrine
temporária no antigo ambiente `staging`. A próxima janela publica o e-commerce
no serviço existente `collab-web` em `homologacao`, conforme o
[roteiro do release](homologacao-railway.md#sequência-operacional-autorizável).
O build local da vitrine segue disponível.

## Preparar o pacote local

Use Node.js 24 e as dependências do lockfile do repositório.

```powershell
npm run build:showcase
npm run test:showcase
```

O primeiro comando mostra dois caminhos. A pasta `.collab-showcase/release-*`
é a raiz de envio. O build local é compilado de uma cópia desse pacote.
Confira o inventário e faça a detecção de segredos no pacote e no histórico
antes da publicação. Registre a revisão, a pasta exata e o inventário conferido
para identificar o material aprovado. O build local, o repositório completo e
os arquivos de ambiente ficam fora do envio.

## Registro da publicação demonstrativa temporária

1. Combine a janela de revisão, o teto autorizado e quem encerra o serviço.
   Com a sessão já autenticada e autorizada, confira o projeto `collab` e o
   ambiente `staging`. Crie apenas um serviço web vazio e dedicado. Registre
   seu ID e o do projeto. Mantenha a fonte GitHub desvinculada.
2. Use o `Dockerfile` da raiz da pasta de publicação. Ele instala pelo lockfile,
   inclui as dependências de build e roda `npm run build` no Node.js 24.
   O início é `npm start`, que executa `next start --hostname 0.0.0.0` e lê
   a porta de `PORT`. A Railway fornece `PORT` e termina o HTTPS na borda.
   Nos ajustes do serviço, configure o healthcheck `GET /` com 60 s de
   tolerância antes do envio. A Railway desativou `railway.json` para novos
   serviços. [Config as Code da Railway](https://docs.railway.com/config-as-code)
   O pacote usa `NODE_ENV=production` em execução
   e desativa a telemetria do Next.js no contêiner. Nenhuma variável privada
   ou conexão de banco é necessária.
3. Confira que o serviço está em staging e que a pasta é a release limpa.
   A pasta gerada fica sob uma regra de exclusão do Git, por isso o envio
   usa --no-gitignore limitado à raiz da release. Publique por envio local
   da CLI, sem conectar um repositório ou habilitar autodeploy:

   ```text
   railway up $PastaRelease --path-as-root --no-gitignore --project $ProjetoId --environment staging --service $ServicoId
   ```

4. Aguarde o healthcheck e solicite um domínio HTTPS do próprio serviço.
   Confira que a URL HTTPS responde 200, envia `X-Robots-Tag: noindex` e mostra
   o aviso de dados fictícios. `noindex` orienta buscadores. Se a revisão
   exigir acesso restrito, defina esse controle antes de compartilhar a URL.
5. No celular, abra catálogo, filtros, produto e páginas institucionais.
   Adicione uma peça aos favoritos e ao carrinho, ajuste a quantidade e
   recarregue. Confirme o subtotal fictício, a ausência de compra e frete e o
   404 em `/admin`, `/entrar` e nas APIs de autenticação, checkout e frete.
   Verifique o carrinho pelo HTTPS para confirmar que o proxy preserva a
   origem apresentada pelo navegador.

## Registro do encerramento e da estimativa de consumo

Mediante autorização, encerre a execução e remova o serviço dedicado e seu
domínio. Confira o ambiente `staging` e a cobrança após a janela para detectar
serviços ativos, volumes, buckets ou outros recursos que possam continuar
gerando consumo. O consumo acumulado até o encerramento continua no ciclo. A franquia e o piso da assinatura se aplicam conforme o plano
vigente.

Planeje uma única instância web Node.js. A Etapa 2.16.3 simulou **0,25 GB de RAM
média**, **0,025 vCPU médio** e **1 GB de saída**, com estimativa de cerca de
**US$ 0,22 por 40 h** nessas premissas. A vitrine não precisa de PostgreSQL,
bucket ou volume persistente. Meça RAM, CPU, tráfego e o pico separado do
build na futura janela autorizada. A estimativa não é uma medição nem um teto.
