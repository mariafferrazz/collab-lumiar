import type { InstitutionalPageKey } from "@/data/institutional-navigation";
import { collabInstagram } from "@/data/institutional-navigation";
import {
  CART_STORAGE_KEY,
  FAVORITES_STORAGE_KEY,
} from "@/lib/commerce/storage";

type Reference = { label: string; href: string };
type Section = {
  id: string;
  title: string;
  paragraphs?: readonly string[];
  points?: readonly string[];
  references?: readonly Reference[];
};

type InstitutionalDocument = {
  description: string;
  sections: readonly Section[];
  related: readonly InstitutionalPageKey[];
};

const cdc = {
  label: "Código de Defesa do Consumidor",
  href: "https://www.planalto.gov.br/ccivil_03/leis/l8078compilado.htm",
};
const ecommerce = {
  label: "Decreto nº 7.962/2013",
  href: "https://www.planalto.gov.br/ccivil_03/_ato2011-2014/2013/decreto/d7962.htm",
};
const lgpd = {
  label: "Lei Geral de Proteção de Dados Pessoais",
  href: "https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2018/lei/l13709compilado.htm",
};
const anpdRights = {
  label: "ANPD – Direitos dos titulares",
  href: "https://www.gov.br/anpd/pt-br/assuntos/titular-de-dados/direito-dos-titulares",
};
const anpdCookies = {
  label: "ANPD – Guia de cookies e proteção de dados pessoais",
  href: "https://www.gov.br/anpd/pt-br/centrais-de-conteudo/materiais-educativos-e-publicacoes/guia-orientativo-cookies-e-protecao-de-dados-pessoais.pdf",
};

export const institutionalRevision = {
  iso: "2026-11-28",
  label: "28 de novembro de 2026",
  notice: "Versão preliminar para revisão. A loja ainda não aceita compras.",
};

export const institutionalContent: Record<
  InstitutionalPageKey,
  InstitutionalDocument
> = {
  terms: {
    description:
      "Conheça as condições de uso da vitrine e o que deverá ser informado antes de uma compra na COLLAB.",
    sections: [
      {
        id: "identificacao",
        title: "Identificação do fornecedor",
        paragraphs: [
          "COLLAB Lumiar é o nome apresentado nesta vitrine. A identificação legal do fornecedor responsável, seu registro, endereço físico e eletrônico e canais de contato ainda aguardam confirmação. Essas informações deverão estar em destaque antes da abertura comercial.",
          "A indicação da autoria de uma peça apresenta quem a criou. A definição de quem venderá, emitirá documentos e assumirá as obrigações de fornecimento será confirmada após a revisão do modelo contratual com os artistas.",
        ],
        references: [ecommerce],
      },
      {
        id: "vitrine-e-compra",
        title: "Vitrine, oferta e confirmação",
        paragraphs: [
          "A navegação pública permite conhecer a curadoria e usar carrinho e favoritos. Nesta fase, incluir uma peça no carrinho ou visualizar uma cotação não conclui pedido nem gera cobrança.",
          "Na operação comercial, a oferta deverá informar as características essenciais, o preço total com despesas adicionais discriminadas, a disponibilidade, as formas de pagamento, o prazo de entrega e as restrições aplicáveis. Antes de concluir, a pessoa compradora deverá poder conferir e corrigir seus dados e consultar as condições da contratação. A confirmação e o contrato deverão ser disponibilizados nos termos do decreto.",
        ],
        references: [cdc, ecommerce],
      },
      {
        id: "uso-da-conta",
        title: "Uso da conta e direitos do consumidor",
        paragraphs: [
          "Use informações corretas, proteja suas credenciais e utilize sua própria conta. Se notar atividade que não reconhece, altere a senha quando o recurso estiver disponível e use o canal formal quando for divulgado.",
          "Os direitos legais relativos a informação, cumprimento da oferta, arrependimento e solução de problemas permanecem aplicáveis. A autoria das peças e a participação de prestadores não transferem para o consumidor as obrigações legais do fornecedor.",
        ],
        references: [cdc],
      },
    ],
    related: ["delivery", "returns", "privacy", "support"],
  },
  returns: {
    description:
      "Entenda o direito de arrependimento, a garantia legal e as opções diante de cancelamento, devolução ou problema com o produto.",
    sections: [
      {
        id: "arrependimento",
        title: "Arrependimento em compras pela internet",
        paragraphs: [
          "O CDC prevê 7 dias para desistir de uma contratação feita fora do estabelecimento comercial, contados da assinatura ou do recebimento, conforme o caso. Não é preciso justificar a desistência. O meio usado para comprar também deverá permitir exercer esse direito.",
          "No arrependimento legal, os valores pagos, inclusive o frete inicial, devem ser restituídos de imediato, com atualização monetária. A devolução é providenciada sem custo ao consumidor. Quando houver pagamento por cartão, o fornecedor deve comunicar de imediato a instituição financeira ou administradora para impedir o lançamento ou providenciar o estorno.",
        ],
        references: [cdc, ecommerce],
      },
      {
        id: "produto-com-problema",
        title: "Produto com vício, avaria ou divergência",
        paragraphs: [
          "Para vício aparente ou de fácil constatação, o CDC estabelece 30 dias para reclamar de produto não durável e 90 dias para produto durável, geralmente a partir da entrega. Se o vício for oculto, a contagem começa quando o problema se torna evidente.",
          "Se o vício não for sanado no prazo legal, em regra de até 30 dias, o consumidor pode escolher substituição, restituição atualizada ou abatimento proporcional. A lei permite exercer essas opções de imediato em situações como a de produto essencial ou quando o reparo comprometer suas características ou valor. Em caso de avaria na entrega ou item diferente do comprado, descreva o ocorrido e guarde o comprovante.",
        ],
        references: [cdc],
      },
      {
        id: "cancelamento",
        title: "Cancelamento, reembolso e troca por preferência",
        paragraphs: [
          "Se o fornecedor não cumprir a oferta, o consumidor pode exigir o cumprimento, aceitar equivalente ou cancelar com restituição do valor antecipado, sem prejuízo de perdas e danos quando cabíveis.",
          "A troca por preferência fora das hipóteses legais, o procedimento de devolução e as instruções de reembolso por modalidade de pagamento ainda serão definidos. A abertura da loja exige um canal funcional para registrar a solicitação e confirmar seu recebimento. Essas definições não restringem os direitos legais.",
        ],
        references: [cdc, ecommerce],
      },
    ],
    related: ["support", "delivery", "terms"],
  },
  delivery: {
    description:
      "Saiba como custos, prazo e condições de entrega deverão ser apresentados antes de uma compra.",
    sections: [
      {
        id: "cotacao",
        title: "Cotação e condições da entrega",
        paragraphs: [
          "A cotação de frete está preparada para consultar o Melhor Envio em ambiente configurado. Ela depende do CEP e do volume dos itens. Uma simulação no carrinho não contrata transporte nem confirma entrega.",
          "Na operação comercial, o custo, a modalidade, o prazo e eventuais restrições de entrega deverão ser informados antes da confirmação, de acordo com o pedido. A região atendida, as transportadoras, a possibilidade de retirada e os prazos operacionais ainda não foram definidos.",
        ],
        references: [ecommerce],
      },
      {
        id: "acompanhamento",
        title: "Endereço, envio e acompanhamento",
        paragraphs: [
          "Confira o endereço e os dados do destinatário antes de finalizar uma compra. O fluxo de pedidos está preparado para registrar a situação do envio. O acompanhamento com código de rastreio depende da modalidade e da operação de transporte que forem definidas.",
          "O processo em caso de tentativa sem sucesso, devolução ao remetente ou alteração de endereço deverá ser definido antes da abertura da loja, preservando a oferta e os direitos do consumidor.",
        ],
      },
      {
        id: "problemas",
        title: "Atraso, extravio ou avaria",
        paragraphs: [
          "Se uma entrega comercial não ocorrer como ofertada, guarde o comprovante e procure o fornecedor pelo canal indicado para o pedido. Em caso de descumprimento da oferta, você pode escolher exigir seu cumprimento, aceitar equivalente ou rescindir e receber a restituição cabível. Para avaria ou item diferente, consulte também as condições de troca e devolução.",
        ],
        references: [cdc],
      },
    ],
    related: ["returns", "support", "terms"],
  },
  privacy: {
    description:
      "Entenda quais dados a COLLAB trata, para que servem, com quem poderão ser compartilhados e quais direitos você pode exercer.",
    sections: [
      {
        id: "dados-e-finalidades",
        title: "Dados e finalidades",
        points: [
          "Conta e segurança. O Better Auth é a biblioteca de autenticação usada pelo site. O ambiente local restrito usa nome, e-mail, situação da verificação e senha protegida por hash. Dados da sessão, como IP e informações do navegador, podem ser usados para autenticação, proteção de acesso e limitação de tentativas.",
          "Conta de cliente e endereços. O sistema está preparado para guardar o nome do destinatário e o endereço, incluindo CEP e complemento quando fornecido, para gerenciar a conta e viabilizar entregas quando as vendas abrirem.",
          "Carrinho e favoritos. O navegador guarda identificadores de produtos e variações e as quantidades do carrinho. A consulta ao catálogo usa os dados necessários para conferir preço e disponibilidade.",
          "Pedidos. Quando houver operação comercial, o sistema usará itens, valores, endereço de entrega e histórico de status para atender, acompanhar e registrar a compra. A vitrine ainda não aceita pedidos ou pagamentos reais.",
          "Diagnóstico técnico. O aplicativo pode registrar eventos e códigos de erro para investigar falhas. IP ou um identificador derivado dele podem ser usados para limitar requisições, conforme o fluxo. Prazos e condições de guarda dos registros da hospedagem ainda precisam ser definidos.",
        ],
      },
      {
        id: "servicos-e-compartilhamento",
        title: "Serviços preparados e compartilhamento",
        points: [
          "Mercado Pago. Com o checkout habilitado, o provedor receberá o e-mail do comprador, os itens, valores e referências do pedido. Os dados do cartão serão tratados no checkout do provedor. A COLLAB receberá referências e status para acompanhar o pagamento.",
          "Melhor Envio. Se a cotação estiver habilitada, enviará os CEPs de origem e destino e os dados dos volumes. A integração de cotação não contrata frete.",
          "Resend. Quando habilitado, o serviço receberá o e-mail do destinatário e o conteúdo necessário para enviar mensagens de autenticação ou atualizações de pedidos. O envio real permanece desativado.",
          "Instagram. Ao acessar o perfil público, você sai para uma plataforma que aplica as próprias regras de privacidade.",
        ],
        paragraphs: [
          "A identificação de quem controla os dados, os papéis dos prestadores e as condições de compartilhamento, inclusive eventual transferência internacional, devem ser informados de acordo com a operação aprovada.",
        ],
      },
      {
        id: "bases-e-guarda",
        title: "Bases legais, proteção e guarda",
        paragraphs: [
          "Cada finalidade deve ter uma base legal aplicável. A execução de pedidos e medidas preliminares solicitadas pelo titular podem se apoiar na execução de contrato. Obrigações fiscais e legais podem exigir tratamento ou guarda de dados. Finalidades de segurança e outros usos exigem análise própria conforme a LGPD.",
          "O aplicativo usa controle de acesso e proteção de senhas. Os períodos de retenção serão definidos por finalidade e obrigação aplicável. Ao fim do tratamento, os dados devem ser eliminados ou ter a guarda justificada nas hipóteses permitidas pela lei.",
        ],
        references: [lgpd],
      },
      {
        id: "direitos",
        title: "Seus direitos e o canal de privacidade",
        paragraphs: [
          "Você pode pedir confirmação de tratamento, acesso, correção e informações sobre compartilhamento. Conforme o caso, pode solicitar portabilidade, anonimização, bloqueio ou eliminação, revisar decisões exclusivamente automatizadas que afetem seus interesses e revogar o consentimento quando ele for a base do tratamento.",
          "O canal formal de privacidade aguarda definição e deverá ser divulgado em Atendimento. O exercício de direitos junto ao controlador é gratuito. Também é possível peticionar à ANPD nas condições aplicáveis. Evite divulgar seus dados em comentários ou mensagens públicas.",
        ],
        references: [lgpd, anpdRights],
      },
    ],
    related: ["cookies", "support", "terms"],
  },
  cookies: {
    description:
      "Veja os cookies de autenticação e o armazenamento do navegador usados por esta versão da COLLAB.",
    sections: [
      {
        id: "sessao",
        title: "Cookies de autenticação",
        paragraphs: [
          "Ao entrar em uma conta, o Better Auth usa o cookie de sessão collab.session_token. O nome pode receber o prefixo __Secure- em HTTPS. A sessão tem validade configurada de 7 dias e pode ser renovada com o uso da conta. Sair encerra a sessão.",
          "O cookie é funcional e protegido contra leitura por scripts da página. Se você bloquear cookies de sessão, talvez não consiga entrar ou acessar áreas privadas.",
        ],
      },
      {
        id: "armazenamento-local",
        title: "Carrinho e favoritos neste navegador",
        points: [
          `${CART_STORAGE_KEY} guarda identificadores de produtos e variações e a quantidade dos itens adicionados ao carrinho.`,
          `${FAVORITES_STORAGE_KEY} guarda os identificadores dos produtos que você favoritou.`,
        ],
        paragraphs: [
          "Esses dados ficam no armazenamento local do navegador. Você pode remover itens no carrinho, desfavoritar produtos ou limpar os dados do site nas configurações do navegador. Limpar os dados do site também pode encerrar sua sessão.",
        ],
      },
      {
        id: "escolhas",
        title: "Escolhas e serviços externos",
        paragraphs: [
          "Esta versão não usa cookies de publicidade ou análise de audiência. Os recursos descritos atendem às funções de conta, carrinho e favoritos. Por isso, não há painel para aceitar ou recusar cookies opcionais nesta versão.",
          "Se uma tecnologia opcional for introduzida, a política deve ser atualizada. Quando a tecnologia depender de consentimento, ela só poderá rodar após uma escolha válida e deverá ser possível revogar essa escolha. Ao seguir um link externo, a plataforma de destino pode usar seus próprios cookies.",
        ],
        references: [anpdCookies, lgpd],
      },
    ],
    related: ["privacy", "support"],
  },
  support: {
    description:
      "Saiba onde acompanhar a COLLAB e quais informações ajudam em dúvidas sobre conta, pedidos, entregas e privacidade.",
    sections: [
      {
        id: "canais",
        title: "Canais disponíveis",
        paragraphs: [
          "O perfil público da COLLAB no Instagram está disponível para acompanhar novidades. O canal formal para solicitações de compra, reclamações e privacidade e o horário de atendimento ainda não foram definidos.",
          "O perfil público não substitui o atendimento formal. Não publique senha, código de acesso, dados de cartão, endereço ou documentos em redes sociais.",
        ],
        references: [
          {
            ...collabInstagram,
            label: `Perfil da COLLAB no Instagram (${collabInstagram.label})`,
          },
        ],
      },
      {
        id: "como-solicitar",
        title: "Conta, pedidos e solicitações",
        paragraphs: [
          "Se já tiver uma conta no ambiente habilitado, entre para consultar seus dados e os registros disponíveis. Quando a loja abrir, o canal eletrônico deverá permitir enviar dúvidas, reclamações, pedidos de suspensão ou cancelamento. A lei prevê confirmação imediata de recebimento e manifestação do fornecedor em até 5 dias.",
          "Para uma solicitação de compra pelo canal formal, informe o número do pedido e descreva o ocorrido. Para privacidade, consulte os direitos e informe apenas o necessário para que a solicitação possa ser identificada.",
        ],
        references: [ecommerce],
      },
    ],
    related: ["returns", "delivery", "privacy"],
  },
};
