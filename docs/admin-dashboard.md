# Painel administrativo

## Ambiente e acesso

O painel da COLLAB LUMIAR utiliza o catálogo, a autenticação e o armazenamento
privado da aplicação. Cada ambiente tem suas próprias contas. As rotas exigem
sessão com papel `ADMIN`. Para histórico de produção e migrações, consulte o
[README](../README.md#banco-autenticação-e-mídias).

## Rotas

| Rota                            | Responsabilidade                                        |
| ------------------------------- | ------------------------------------------------------- |
| `/admin`                        | indicadores reais, itens recentes, pendências e atalhos |
| `/admin/artistas`               | busca, filtro, paginação e estado dos artistas          |
| `/admin/artistas/novo`          | cadastro de artista                                     |
| `/admin/artistas/[id]`          | detalhes, produtos associados e ativação/desativação    |
| `/admin/artistas/[id]/editar`   | edição de artista                                       |
| `/admin/categorias`             | busca, hierarquia, ordenação e proteção de vínculos     |
| `/admin/categorias/nova`        | cadastro de categoria                                   |
| `/admin/categorias/[id]/editar` | edição e remoção protegida                              |
| `/admin/produtos`               | busca, filtro por publicação e paginação                |
| `/admin/produtos/novo`          | criação inicial em rascunho                             |
| `/admin/produtos/[id]`          | revisão, publicação, variações, imagens e logística     |
| `/admin/produtos/[id]/editar`   | edição de dados básicos e categorias                    |
| `/admin/estoque`                | busca por produto/SKU e atualização concorrente         |
| `/admin/financeiro`             | políticas, taxas, tributos e precificação               |

O layout oferece menu lateral no desktop, navegação expansível no mobile,
títulos compactos com ações em texto e ícones, breadcrumbs, mensagens acessíveis
e confirmações
para ações destrutivas.

## Autorização

- o proxy redireciona visitantes sem cookie para o login;
- cada página chama `requireAdminSession()` no servidor;
- o layout também revalida a sessão e o papel;
- cada Server Action chama `requireAdminSession()` antes de ler ou alterar
  dados;
- o papel `ADMIN` é lido da sessão do Better Auth e nunca do formulário;
- não existe parâmetro, cookie de desenvolvimento ou senha fixa que ignore a
  autorização;
- erros conhecidos do PostgreSQL são convertidos em mensagens seguras, sem SQL,
  nomes internos ou dados da conexão.

O cadastro público continua desabilitado. Usuários `ADMIN` usados nos testes são
criados no PostgreSQL descartável e eliminados junto com o contêiner. Para
pré-visualização manual, uma única conta pode ser provisionada no PostgreSQL
local persistente pelo procedimento de
[Pré-visualização local](local-admin-preview.md), sem acessar Railway.

## Fluxos e validações

### Artistas

Em **Artistas**, preencha o nome do artista e o nome da marca em campos
obrigatórios. A biografia e os perfis do Instagram são preenchidos separadamente.
O painel separa automaticamente os dados dos perfis cadastrados no formato
anterior. Artistas antigos sem marca continuam na vitrine e o formulário exige
a marca no próximo salvamento.
Em **Artistas → artista → Imagens do artista**, selecione ou arraste a fotografia
ou a logo após informar o texto alternativo. A desativação preserva produtos e
histórico e torna as mídias do artista privadas.

### Categorias

Nome, slug, descrição, categoria principal e ordem são validados no servidor.
Slugs duplicados, autorreferência, ciclos, categorias com descendentes e
categorias vinculadas a produtos são bloqueados pela aplicação e/ou pelas
restrições PostgreSQL. O schema não possui um campo ativo, portanto ativação e
desativação de categorias não foram inventadas.

### Produtos, preços e variações

Produtos são criados como `draft`. Preços são interpretados como texto decimal
e convertidos para centavos inteiros sem aritmética monetária de ponto
flutuante. Artista e categorias são conferidos no banco antes da gravação, e a
associação N:N é atualizada em transação.

Marque **Este produto não possui variações** na criação ou edição. Após salvar
o rascunho, gerencie **SKU e estoque**, **Imagens**, **Financeiro** e **Logística**
nos detalhes do produto. A vitrine simples usa a galeria geral e apresenta a compra
sem seletor de opções. A validação comercial segue as regras vigentes.

Ao alternar o tipo, confirme a mudança se já houver SKUs. O modo simples usa
a opção disponível que aparecia primeiro ou a primeira disponível cadastrada.
As demais opções mantêm seus IDs, imagens e saldo. Ao voltar ao modo com
variações, as opções disponíveis são restauradas. Escolher **Exibir esta opção
primeiro** substitui a escolha anterior. Quando a escolha é desativada, a
primeira opção disponível assume o lugar.

Em **Produtos → produto → Variações**, use **Adicionar variação** ou abra o
card da opção existente. Cada card mostra foto, SKU, atributos, preço, saldo,
status e a marcação **Padrão**. Os grupos de edição separam dados, estoque,
precificação e logística. Em rascunhos, **Foto da variação** oferece a galeria
geral e as miniaturas das fotos do produto. Os formulários exibem valores
salvos, destacam alterações pendentes e mostram o resultado da gravação junto
ao botão de salvar. Uma criação bem-sucedida limpa os campos, inclusive os
atributos, para o próximo cadastro. Em caso de erro, os campos ficam preenchidos.
Ao navegar pelos links do painel, confirme antes de descartar alterações.

### Estoque

Cada ajuste usa o `updated_at` e a quantidade originalmente observados como
versão otimista e roda em transação `serializable`. Se outro ajuste vencer a
corrida, nenhuma quantidade é sobrescrita e o operador precisa atualizar a
tela. O ajuste manual utiliza o fluxo de estoque existente.

### Imagens

Em **Produtos → produto → Imagens**, use **Selecionar imagens** ou arraste
os arquivos. A tela mostra miniatura, nome, progresso e resultado de cada
upload. A biblioteca distingue capa, ordem, fotos privadas e vínculos com
variações. Em rascunhos, o ADMIN pode vincular ou desvincular fotos, vincular
uma seleção, ordenar a galeria e definir a capa. A biblioteca é atualizada
após a resposta do servidor.

Consulte [Armazenamento de imagens](media-storage.md) para formatos, variantes,
limites e controle de acesso.

### Logística

Há perfis para produto e para variação, com peso e dimensões separados entre o
item e a embalagem pronta. Fragilidade, envio separado e unidades por embalagem
respeitam os checks do banco. Nenhuma cotação ou chamada ao Melhor Envio é feita.

### Financeiro

O painel registra políticas, taxas, tributos, custo do artista e cenários por
produto ou variação. Os formulários apresentam o custo e o cenário corrente
da versão vigente quando houver. Um cenário só atualiza o preço do catálogo
após validação de `ADMIN`. Consulte a regra `collab-pricing-v3` no
[modelo financeiro](financial-model.md).

## Catálogo público

O produto publicado entra na vitrine com seus vínculos e mídias elegíveis.
A comercialização depende da precificação validada e das demais condições
comerciais. A rota `/admin/produtos/[id]/preview` oferece prévia privada com
sessão `ADMIN`. Consulte a [regra da vitrine](../README.md#vitrine-pública-e-elegibilidade-comercial).

## Testes

Os testes unitários cobrem validações de slug, moeda, UUID, SKU, estoque,
imagem, logística, cálculo financeiro inteiro, gross-up, arredondamentos,
adaptador indisponível e a presença da revalidação de `ADMIN` em todas as
Server Actions.

No PostgreSQL 18 descartável, a suíte executa as migrations e valida o CRUD do
painel, relações, publicação, arquivamento, slug duplicado, categoria vinculada,
ciclo, desativação de artista, concorrência de estoque, consulta pública e
permissões reais `CUSTOMER`/`ADMIN` do Better Auth. Nenhuma fixture de teste usa
a Railway.
