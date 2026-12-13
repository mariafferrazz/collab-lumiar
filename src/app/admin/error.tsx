"use client";

import { AdminPageHeader } from "@/components/admin/admin-ui";
import { RefreshIcon } from "@/components/ui/icons";

export default function AdminError({ retry }: { retry: () => void }) {
  return (
    <div className="grid gap-3">
      <AdminPageHeader
        title="Falha ao carregar o painel"
        action={
          <button className="button-primary" onClick={retry} type="button">
            <RefreshIcon className="size-4" />
            Tentar novamente
          </button>
        }
      />
      <p className="text-sm text-muted">
        Se o erro persistir, informe o problema sem compartilhar dados
        sensíveis.
      </p>
    </div>
  );
}
