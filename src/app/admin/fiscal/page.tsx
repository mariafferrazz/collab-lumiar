import { randomUUID } from "node:crypto";

import type { Metadata } from "next";
import Link from "next/link";

import {
  createFiscalDocumentDraftAction,
  recordFiscalSettingsReviewAction,
  saveFiscalSettingsAction,
  saveProductFiscalProfileAction,
} from "@/app/admin/actions";
import {
  AdminBreadcrumbs,
  AdminEmptyState,
  AdminMetricCard,
  AdminPageHeader,
} from "@/components/admin/admin-ui";
import {
  FiscalDocumentDraftForm,
  FiscalSettingsForm,
  FiscalSettingsReviewForm,
  ProductFiscalProfileForm,
} from "@/components/admin/fiscal-forms";
import { formatPrice } from "@/lib/format";
import { requireAdminSession } from "@/lib/server/auth-session";
import { fiscalService } from "@/lib/server/fiscal";

export const metadata: Metadata = { title: "Fiscal — Administração" };

const configurationLabels = {
  incomplete: "Incompleta",
  pending_accounting_validation: "Validação contábil pendente",
  validated: "Validada",
} as const;

const documentStatusLabels = {
  draft: "Rascunho",
  pending_submission: "Envio pendente",
  submitted: "Enviado",
  authorized: "Autorizado",
  rejected: "Rejeitado",
  cancellation_pending: "Cancelamento pendente",
  cancelled: "Cancelado",
  error: "Falha",
} as const;

const documentTypeLabels = {
  nfe: "NF-e",
  nfce: "NFC-e",
  nfse: "NFS-e",
  other: "Outro",
} as const;

export default async function FiscalAdminPage() {
  await requireAdminSession();
  const dashboard = await fiscalService.dashboard();
  const { settings, settingsReview, settingsRevision } = dashboard;

  return (
    <div className="grid gap-6">
      <AdminBreadcrumbs
        items={[
          { label: "Administração", href: "/admin" },
          { label: "Fiscal" },
        ]}
      />
      <AdminPageHeader
        action={
          dashboard.available ? (
            <Link className="button-secondary" href="/admin/fiscal/exportar">
              Exportar conferência CSV
            </Link>
          ) : undefined
        }
        description="Cadastre dados para conferência contábil e acompanhe rascunhos fiscais. Emissão, cancelamento e arquivos oficiais permanecem desativados."
        eyebrow="Estrutura fiscal"
        title="Configuração e documentos"
      />

      {!dashboard.available ? (
        <AdminEmptyState
          description="A migration 0007_collab_fiscal está preparada, mas não foi aplicada neste banco. Catálogo, pedidos e financeiro continuam operando sem alterações."
          title="Estrutura fiscal pendente"
        />
      ) : (
        <>
          <aside className="rounded-2xl border border-warning/25 bg-warning/8 p-5 text-sm leading-6 text-ink">
            <strong>Emissão fiscal desativada.</strong> Nenhum regime, NCM,
            CEST, CFOP, alíquota ou modelo comercial é inferido pelo sistema.
            Compra e revenda, consignação ou intermediação dependem de definição
            contratual e contábil.
          </aside>

          <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
            <AdminMetricCard
              label="Configuração pendente"
              value={dashboard.metrics.configurationPending}
            />
            <AdminMetricCard
              label="Produtos pendentes"
              value={dashboard.metrics.productsPending}
            />
            <AdminMetricCard
              label="Pedidos sem documento"
              value={dashboard.metrics.ordersWithoutDocument}
            />
            <AdminMetricCard
              label="Documentos registrados"
              value={dashboard.metrics.documents}
            />
            <AdminMetricCard
              label="Falhas ou rejeições"
              value={dashboard.metrics.inconsistentDocuments}
            />
          </section>

          <section className="rounded-[1.5rem] border border-brand/12 bg-surface p-5 sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="font-display text-3xl text-brand">
                  Estabelecimento emitente
                </h2>
                <p className="mt-2 max-w-3xl text-sm leading-6 text-muted">
                  Dados privados, visíveis somente ao ADMIN. Campos vazios
                  permanecem explicitamente pendentes; nenhuma escolha
                  tributária é feita automaticamente.
                </p>
              </div>
              <span className="rounded-full bg-brand/8 px-3 py-1 text-xs font-bold text-brand">
                {settingsReview?.decision === "rejected"
                  ? "Rejeitada"
                  : settings?.status === "validated" && !settingsReview
                    ? "Aprovação sem evidência cadastrada"
                    : settings
                      ? configurationLabels[settings.status]
                      : "Não cadastrada"}
              </span>
            </div>
            <div className="mt-6">
              <FiscalSettingsForm
                action={saveFiscalSettingsAction}
                settings={settings}
              />
            </div>
            {settings?.status === "pending_accounting_validation" &&
            settingsRevision ? (
              <div className="mt-6 border-t border-brand/12 pt-5">
                <h3 className="text-lg font-bold text-brand">
                  Validação contábil
                </h3>
                <p className="mb-4 mt-2 text-sm text-muted">
                  Registre a decisão do contador sobre a configuração salva.
                </p>
                <FiscalSettingsReviewForm
                  action={recordFiscalSettingsReviewAction}
                  revision={settingsRevision}
                />
              </div>
            ) : null}
            {settingsReview ? (
              <dl className="mt-6 grid gap-3 rounded-xl bg-brand/5 p-4 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-muted">Responsável contábil</dt>
                  <dd>{settingsReview.accountant}</dd>
                </div>
                <div>
                  <dt className="text-muted">Data da análise</dt>
                  <dd>
                    {settingsReview.reviewedOn.split("-").reverse().join("/")}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted">Referência do parecer</dt>
                  <dd className="break-words">{settingsReview.reference}</dd>
                </div>
                <div>
                  <dt className="text-muted">Registro no ADMIN</dt>
                  <dd>
                    {settingsReview.recordedBy} ·{" "}
                    {settingsReview.recordedAt.toLocaleString("pt-BR", {
                      timeZone: "America/Sao_Paulo",
                    })}
                  </dd>
                </div>
              </dl>
            ) : settings?.status === "validated" ? (
              <p className="mt-4 text-sm text-muted">
                Encaminhe a configuração para análise para registrar a evidência
                da aprovação.
              </p>
            ) : null}
          </section>

          <section className="rounded-[1.5rem] border border-brand/12 bg-surface p-5 sm:p-6">
            <h2 className="font-display text-3xl text-brand">
              Classificação fiscal dos produtos
            </h2>
            <p className="mt-2 text-sm leading-6 text-muted">
              Os campos são opcionais para rascunhos. A validação definitiva
              deve vir da contabilidade e do emissor escolhido.
            </p>
            {dashboard.products.length ? (
              <div className="mt-5 grid gap-3">
                {dashboard.products.map((product) => (
                  <details
                    className="rounded-2xl border border-brand/12 bg-background p-4"
                    key={product.id}
                  >
                    <summary className="cursor-pointer list-none font-bold text-ink">
                      <span className="flex flex-wrap items-center justify-between gap-3">
                        <span>{product.name}</span>
                        <span className="text-xs text-muted">
                          {product.fiscalStatus
                            ? configurationLabels[product.fiscalStatus]
                            : "Sem classificação"}
                        </span>
                      </span>
                    </summary>
                    <div className="mt-5 border-t border-brand/10 pt-5">
                      <ProductFiscalProfileForm
                        action={saveProductFiscalProfileAction}
                        product={product}
                      />
                    </div>
                  </details>
                ))}
              </div>
            ) : (
              <AdminEmptyState
                description="Cadastre produtos em rascunho antes de preparar a classificação fiscal."
                title="Nenhum produto cadastrado"
              />
            )}
          </section>

          <section className="grid gap-6 xl:grid-cols-2">
            <div className="rounded-[1.5rem] border border-brand/12 bg-surface p-5 sm:p-6">
              <h2 className="font-display text-3xl text-brand">
                Pedidos sem documento
              </h2>
              <p className="mt-2 text-sm leading-6 text-muted">
                Somente pedidos com pagamento aprovado podem gerar um rascunho
                interno. O rascunho não representa emissão.
              </p>
              {dashboard.ordersWithoutDocument.length ? (
                <div className="mt-5">
                  <FiscalDocumentDraftForm
                    action={createFiscalDocumentDraftAction}
                    idempotencyKey={randomUUID()}
                    orders={dashboard.ordersWithoutDocument.map((order) => ({
                      id: order.id,
                      label: `${order.id.slice(0, 8)} · ${formatPrice(order.totalAmountInCents ?? 0)}`,
                    }))}
                  />
                </div>
              ) : (
                <div className="mt-5">
                  <AdminEmptyState
                    description="Não existem pedidos pagos aguardando preparação fiscal."
                    title="Nenhuma pendência"
                  />
                </div>
              )}
            </div>

            <div className="rounded-[1.5rem] border border-brand/12 bg-surface p-5 sm:p-6">
              <h2 className="font-display text-3xl text-brand">Documentos</h2>
              <p className="mt-2 text-sm leading-6 text-muted">
                Autorização somente poderá ser registrada por confirmação
                confiável do futuro emissor. Não há ação manual para
                autorizá-la.
              </p>
              {dashboard.documents.length ? (
                <ul className="mt-5 divide-y divide-brand/10">
                  {dashboard.documents.map((document) => (
                    <li className="py-4 text-sm" key={document.id}>
                      <div className="flex flex-wrap justify-between gap-3">
                        <strong>
                          {documentTypeLabels[document.documentType]} · pedido{" "}
                          {document.orderId.slice(0, 8)}
                        </strong>
                        <span className="text-xs font-bold text-brand">
                          {documentStatusLabels[document.status]}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-muted">
                        {document.documentNumber
                          ? `Número ${document.documentNumber}${document.series ? ` · série ${document.series}` : ""}`
                          : "Sem número oficial"}
                      </p>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="mt-5">
                  <AdminEmptyState
                    description="Nenhum documento fiscal foi registrado."
                    title="Histórico vazio"
                  />
                </div>
              )}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
