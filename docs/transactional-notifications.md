# E-mails transacionais da COLLAB LUMIAR

## Estado desta etapa

A fila existente registra oito tipos de eventos do pedido.

1. pedido aguardando pagamento;
2. pagamento confirmado;
3. pagamento rejeitado ou cancelado;
4. pedido em preparação;
5. pedido enviado;
6. pedido entregue;
7. pedido cancelado;
8. reembolso registrado.

O processador administrativo envia e-mail somente na criação do pedido e
na confirmação verificada do pagamento. Cada aviso é enviado às duas
administradoras na mesma chamada ao Resend. A mensagem em HTML e texto inclui
a referência do pedido, o total e um link para a página protegida no painel.
O Gmail oficial recebe as respostas por meio do campo `Reply-To`.
Os e-mails de autenticação mantêm sua configuração própria.

O envio real permanece desabilitado. A migration
`0008_collab_transactional_notifications` está aplicada exclusivamente ao
PostgreSQL local persistente pelo runner `db:local:notifications`. O runner
valida o destino, o backup restaurado, o ensaio e a autorização vinculada ao
checksum antes da aplicação.

## Origem confiável dos eventos

O PostgreSQL grava a notificação na mesma transação do evento comercial.
Somente depois do commit o processador consegue ler a fila e chamar o provedor.
Os eventos registrados na fila têm as seguintes origens.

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
partir dos históricos de criação e pagamento confirmado posteriores à instalação
da `0008`. Essa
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
somente contagens. Revise antes da ativação os avisos de criação e pagamento
que já estão pendentes ou podem ser recuperados. Sem `--send` ou com a
integração desativada, o comando termina sem consultar o banco ou chamar o
provedor.

## Configuração server-only

O envio administrativo fica desativado por padrão. A URL deve ser a origem
HTTPS da loja, o remetente deve usar um domínio verificado no Resend, e os
endereços das administradoras devem ser distintos.

```dotenv
ADMIN_NOTIFICATIONS_ENABLED=false
ADMIN_NOTIFICATIONS_FROM=
ADMIN_NOTIFICATIONS_REPLY_TO=
ADMIN_NOTIFICATIONS_RECIPIENT_1=
ADMIN_NOTIFICATIONS_RECIPIENT_2=
BETTER_AUTH_URL=
RESEND_API_KEY=
```

Preencha `ADMIN_NOTIFICATIONS_REPLY_TO` com o Gmail oficial. Após verificar o
domínio e obter autorização para o envio, configure
`ADMIN_NOTIFICATIONS_ENABLED=true` e agende o comando acima. As variáveis são
lidas no servidor. Armazene a chave no gerenciador de segredos do ambiente
autorizado.

## Preparação futura do domínio

Em homologação, com todas as filas desabilitadas, o Worker encerra antes de
conectar ao banco. Use o processo contínuo com `--watch` depois de aprovar ao
menos uma fila. O modo `--send` exige autorização e um único serviço remetente.
O loop espera 60 segundos entre ciclos, aceita SIGINT/SIGTERM e fecha o pool
após concluir a tarefa em curso. [Comandos e variáveis](homologacao-railway.md#web-e-worker)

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

## WhatsApp administrativo

O processador usa a WhatsApp Business Cloud API exclusivamente para pagamentos
confirmados. A migration `0009_collab_whatsapp_notification_targets` acrescenta
duas entregas individuais na outbox existente, cada uma com suas próprias
tentativas e deduplicação. O Resend continua com os eventos e a configuração da
Etapa 1. O painel do pedido mantém a visualização dos avisos por e-mail.

Use um template aprovado pela Meta, sem botões nem cabeçalho com parâmetros.
Configure parâmetros posicionais no corpo. `{{1}}` é a referência do pedido,
`{{2}}` é o valor em BRL e `{{3}}` é o link HTTPS protegido pelo login de ADMIN.
Um texto para submeter à aprovação é “O pagamento do pedido {{1}}, no valor de
{{2}}, foi confirmado. Acompanhe o pedido no painel da COLLAB em {{3}} quando
precisar consultar os detalhes.”

```dotenv
ADMIN_WHATSAPP_ENABLED=false
ADMIN_WHATSAPP_ACCESS_TOKEN=
ADMIN_WHATSAPP_PHONE_NUMBER_ID=
ADMIN_WHATSAPP_API_VERSION=
ADMIN_WHATSAPP_TEMPLATE_NAME=
ADMIN_WHATSAPP_TEMPLATE_LANGUAGE=
ADMIN_WHATSAPP_RECIPIENT_1=
ADMIN_WHATSAPP_RECIPIENT_2=
BETTER_AUTH_URL=
```

Depois de provisionar o número de envio na conta oficial da Meta, configure o
ID do número, um token com `whatsapp_business_messaging`, uma versão ativa da
Graph API e o nome do template aprovado. O idioma padrão é `pt_BR`. As duas
administradoras devem ter consentido em receber os avisos e ter números distintos
em formato internacional. Guarde o token no gerenciador de segredos. Configure
a origem HTTPS do painel em `BETTER_AUTH_URL`.

A ativação requer autorização para aplicar a `0009` no destino e ligar
`ADMIN_WHATSAPP_ENABLED=true` no ambiente do processador existente. Revise as
confirmações pendentes desde a aplicação da migration, pois ela delimita o início
dos pagamentos elegíveis. Use `npm run notifications:process -- --send` no mesmo
agendamento do Resend. Mantenha cada número no seu próprio slot. Revise as
entregas pendentes antes de substituir um número. Sem a flag ou com a
configuração incompleta, o WhatsApp fica desativado. O aceite da API não confirma
a entrega.
Respostas incertas ficam para reconciliação e o sistema não repete automaticamente
essas tentativas.
