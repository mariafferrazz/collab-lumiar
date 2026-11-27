import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

export const instant = false;

export const metadata: Metadata = {
  title: "Retorno do pagamento",
  robots: { index: false, follow: false },
};

const CONTENT = {
  sucesso: {
    title: "Pagamento enviado para confirmação",
    message:
      "O retorno do checkout não confirma o recebimento. O pedido será atualizado somente após a validação segura do Mercado Pago.",
  },
  pendente: {
    title: "Pagamento pendente",
    message:
      "Alguns meios, como boleto e Pix ainda não concluído, podem permanecer pendentes. Acompanhe o estado em seus pedidos.",
  },
  falha: {
    title: "Pagamento não concluído",
    message:
      "A tentativa não foi confirmada. Nenhuma mensagem desta página altera o estado financeiro do pedido.",
  },
} as const;

export default async function PaymentReturnPage({
  params,
}: PageProps<"/pagamento/retorno/[status]">) {
  const { status } = await params;
  const content = CONTENT[status as keyof typeof CONTENT];
  if (!content) notFound();
  return (
    <main id="conteudo" className="page-shell py-16 sm:py-24">
      <section className="mx-auto max-w-2xl rounded-[2rem] border border-brand/15 bg-surface p-8 text-center sm:p-12">
        <p className="eyebrow">Mercado Pago</p>
        <h1 className="mt-4 font-display text-5xl text-brand">
          {content.title}
        </h1>
        <p className="mt-5 leading-7 text-muted">{content.message}</p>
        <div className="mt-8 flex flex-wrap justify-center gap-3">
          <Link className="button-primary" href="/minha-conta/pedidos">
            Ver meus pedidos
          </Link>
          <Link className="button-secondary" href="/">
            Voltar à loja
          </Link>
        </div>
      </section>
    </main>
  );
}
