# E-mails transacionais da COLLAB LUMIAR

## Estado desta etapa

A aplicação possui oito templates comerciais responsivos em HTML e texto:

1. pedido aguardando pagamento;
2. pagamento confirmado;
3. pagamento rejeitado ou cancelado;
4. pedido em preparação;
5. pedido enviado;
6. pedido entregue;
7. pedido cancelado;
8. reembolso registrado.

Os templates usam a identidade vinho e creme da COLLAB LUMIAR. O conteúdo é
limitado ao número e estado do pedido, itens, quantidades, total público e, se
necessário, cidade/UF. Custos internos, margens, repasses, credenciais e dados
financeiros privados não são incluídos.

O envio real permanece desabilitado. A migration
`0008_collab_transactional_notifications` está aplicada exclusivamente ao
PostgreSQL local persistente pelo runner `db:local:notifications`. O runner
valida o destino, o backup restaurado, o ensaio e a autorização vinculada ao
checksum antes da aplicação.

## Origem confiável dos eventos

O PostgreSQL grava a notificação na mesma transação do evento comercial.
Somente depois do commit o processador consegue ler a fila e chamar o provedor.
Os eventos elegíveis são:

- criação idempotente do pedido gera “aguardando pagamento”;
- confirmação de pagamento usa somente o resultado verificado no provedor;
- rejeição, cancelamento e reembolso usam eventos verificados e persistidos;
- preparação, envio e entrega exigem ação administrativa autenticada e a
  transição válida do pedido;
- cancelamento usa a rotina transacional existente do pedido.

O retorno visual do checkout nunca confirma pagamento nem dispara e-mail.
Falhas de e-mail são isoladas: não desfazem nem alteram pedidos, pagamentos,
reservas, estoque ou lançamentos financeiros.

Se a gravação na fila falhar, a transação inteira é revertida. Se o commit já
tiver terminado, a interrupção da aplicação não perde a notificação. O evento
de pagamento é enfileirado no commit depois que o webhook foi confirmado como
processado e vinculado à tentativa correspondente.

Antes de processar os envios, o comando busca até 50 notificações ausentes a
partir dos históricos confirmados posteriores à instalação da `0008`. Essa
recuperação só insere na fila e preserva os registros comerciais. Eventos
anteriores à instalação ficam fora da recuperação automática para evitar
disparos retroativos.

## Idempotência e estados

A outbox usa um ID determinístico por pedido e tipo, com unicidade dessa
combinação e dos vínculos aos eventos de origem. Isso protege tanto a captura
transacional quanto a recuperação. Os processadores reivindicam itens com
bloqueio de linha, impedindo processamento concorrente duplicado.

Estados operacionais:

- `pending`: aguardando processamento;
- `processing`: item reivindicado por um worker;
- `retry_scheduled`: falha temporária com nova tentativa progressiva;
- `accepted`: o provedor aceitou a requisição e devolveu um identificador;
- `failed`: falha permanente ou limite de tentativas;
- `reconciliation_required`: resultado ambíguo que exige consulta ao
  provedor antes de qualquer nova tentativa.

Aceitação pelo Resend não significa entrega ao destinatário. Cada tentativa é
append-only e registra apenas metadados operacionais; destinatário, corpo do
e-mail e dados privados não ficam gravados na outbox.

As retentativas usam a mesma chave de idempotência no Resend. Erros de limite
são reagendados. Respostas ambíguas, conflitos e falhas de gravação após a
chamada exigem reconciliação antes de qualquer reenvio.

## Operação administrativa

O detalhe administrativo do pedido exibe somente o estado das notificações.
Não existe botão para enviar conteúdo arbitrário ou repetir manualmente uma
mensagem. Enquanto a `0008` estiver pendente, a interface informa que a fila
não está instalada e nenhuma notificação comercial é enviada.

Depois da aplicação autorizada da migration e da verificação do domínio, um
operador autorizado pode agendar `npm run notifications:process -- --send` em
um ambiente privado com as dependências e as variáveis documentadas. Cada
execução processa um lote limitado, inclusive retentativas vencidas, e imprime
somente contagens. Sem `--send`, o comando termina sem consultar o banco ou
chamar o provedor. A etapa atual não agenda esse comando.

## Configuração server-only

A integração reutiliza as variáveis já existentes:

```dotenv
BETTER_AUTH_URL=
AUTH_EMAIL_PROVIDER=
AUTH_EMAIL_FROM=
RESEND_API_KEY=
```

`AUTH_EMAIL_PROVIDER=resend` só deve ser usado depois da validação oficial.
Todas as variáveis são server-only, sem prefixo `NEXT_PUBLIC_`. Chaves reais
pertencem ao gerenciador seguro do ambiente autorizado, nunca ao Git.

## Preparação futura do domínio

Quando a proprietária tiver o domínio oficial e autorizar a ativação:

1. escolher um domínio ou subdomínio de envio que pertença à loja;
2. adicioná-lo à conta oficial do Resend;
3. publicar exatamente os registros SPF e DKIM fornecidos pelo painel, evitando
   registros SPF conflitantes;
4. aguardar a verificação completa e definir um remetente autorizado;
5. criar uma chave de escopo mínimo e armazená-la no gerenciador seguro;
6. configurar a origem HTTPS definitiva em `BETTER_AUTH_URL`;
7. testar com destinatários controlados e verificar links, versão texto, spam e
   eventos do provedor;
8. implementar, se autorizado, reconciliação autenticada dos eventos de entrega.

Nenhum domínio, registro DNS, chave, remetente ou envio real é criado por esta
etapa.
