import { deliveryContact } from "@/data/delivery-contact";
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
  revision?: { iso: string; label: string };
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

const policyRevision = {
  iso: "2026-12-02",
  label: "2 de dezembro de 2026",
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
      "Na COLLAB, valorizamos o trabalho de artistas e produtores independentes. Queremos oferecer uma experiência de compra transparente e um atendimento cuidadoso em todas as etapas.",
    revision: policyRevision,
    sections: [
      {
        id: "arrependimento",
        title: "Direito de arrependimento",
        paragraphs: [
          "Você poderá solicitar a devolução de um produto comprado em nosso site em até 7 dias corridos após seu recebimento, sem necessidade de justificativa. Esse direito também vale para compras feitas no site com retirada presencial. Nesse caso, o prazo começa na data da retirada.",
          "Nessa situação, a COLLAB organizará o procedimento de devolução sem custo para você.",
          "Os valores pagos serão restituídos integralmente, incluindo o frete da entrega original quando houver, conforme a legislação aplicável.",
        ],
        references: [cdc, ecommerce],
      },
      {
        id: "produto-com-problema",
        title: "Produtos com defeito ou avaria",
        paragraphs: [
          "Caso o produto apresente defeito, dano no transporte ou seja diferente do anunciado, entre em contato com nosso atendimento.",
          "Sempre que possível, informe o número do pedido e envie fotografias para facilitar a análise. As fotografias não são condição obrigatória para o exercício dos direitos legais.",
          "A COLLAB orientará sobre os procedimentos de troca, reparação, restituição ou outras soluções previstas no Código de Defesa do Consumidor. A garantia legal e a garantia contratual, quando oferecida, continuam aplicáveis.",
        ],
        references: [cdc],
      },
      {
        id: "produtos-artesanais",
        title: "Produtos artesanais e autorais",
        paragraphs: [
          "Alguns produtos são feitos manualmente e podem apresentar pequenas variações naturais, devidamente informadas em sua descrição.",
          "Produtos artesanais e autorais também estão sujeitos aos direitos legais do consumidor, incluindo arrependimento, garantias e soluções em caso de defeito, avaria ou divergência com a oferta.",
        ],
      },
      {
        id: "trocas-por-preferencia",
        title: "Trocas por preferência",
        paragraphs: [
          "A COLLAB oferece somente as trocas e devoluções exigidas pela legislação brasileira.",
          "Após o prazo legal de arrependimento, a COLLAB não oferece trocas por preferência de cor, tamanho ou modelo. Os direitos relativos a defeitos, avarias, divergências com a oferta e garantias continuam valendo.",
        ],
      },
      {
        id: "cancelamento",
        title: "Reembolsos",
        paragraphs: [
          "Quando a restituição for devida, a COLLAB providenciará o procedimento correspondente, utilizando os recursos do Mercado Pago e observando a legislação aplicável.",
          "O prazo para o valor aparecer na conta ou fatura poderá variar conforme o meio de pagamento, sem afastar as obrigações legais da loja.",
        ],
      },
      {
        id: "atendimento",
        title: "Atendimento",
        paragraphs: [
          "O e-mail oficial para solicitações de troca, devolução e reembolso ainda será definido.",
          "O recebimento da solicitação de arrependimento será confirmado imediatamente, com acompanhamento até a conclusão.",
        ],
        references: [ecommerce],
      },
    ],
    related: ["support", "delivery", "terms"],
  },
  delivery: {
    description:
      "Saiba como serão calculados o frete e os prazos e como acompanhar seu pedido.",
    revision: policyRevision,
    sections: [
      {
        id: "cotacao",
        title: "Cálculo do frete",
        paragraphs: [
          "O frete será calculado separadamente do preço dos produtos, por meio da integração da COLLAB com o Melhor Envio.",
          "O valor e as modalidades disponíveis dependerão do CEP de destino, das características dos produtos e das condições das transportadoras.",
        ],
        references: [ecommerce],
      },
      {
        id: "preparacao",
        title: "Preparação dos pedidos",
        paragraphs: [
          "Como trabalhamos com artistas e produtores independentes, alguns produtos podem exigir prazos específicos de preparação.",
          "O prazo aplicável será informado antes da conclusão da compra.",
        ],
      },
      {
        id: "acompanhamento",
        title: "Envio e rastreamento",
        paragraphs: [
          "Após a postagem, a COLLAB disponibilizará as informações de acompanhamento da entrega, quando fornecidas pela transportadora.",
        ],
      },
      {
        id: "remessas",
        title: "Pedidos com produtos de diferentes artistas",
        paragraphs: [
          "Os prazos de preparação e as necessidades de embalagem podem variar conforme os produtos selecionados.",
          "Caso seja necessário realizar remessas separadas, o cliente será informado das condições e dos custos aplicáveis antes de confirmar o pedido.",
        ],
      },
      {
        id: "problemas",
        title: "Atrasos e problemas na entrega",
        paragraphs: [
          "Em caso de atraso, extravio ou avaria, o cliente poderá entrar em contato com a COLLAB.",
          "A loja acompanhará a ocorrência junto ao serviço de transporte e adotará as providências cabíveis conforme a legislação.",
        ],
        references: [cdc],
      },
      ...(deliveryContact
        ? [
            {
              id: "retirada",
              title: "Retirada presencial",
              paragraphs: [deliveryContact.pickupAddress],
            },
            {
              id: "atendimento",
              title: "Atendimento",
              paragraphs: [
                "Para dúvidas relacionadas a entregas, fale com a COLLAB pelo WhatsApp.",
              ],
              references: [deliveryContact.whatsapp],
            },
          ]
        : []),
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
