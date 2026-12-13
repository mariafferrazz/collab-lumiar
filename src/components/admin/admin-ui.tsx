import Link from "next/link";
import type { ReactNode } from "react";
import {
  ArrowRightIcon,
  DownloadIcon,
  EditIcon,
  EyeIcon,
  PlusIcon,
} from "@/components/ui/icons";
import type { SalesChannel } from "@/lib/orders/channel-routing";

const salesChannels = [
  { value: null, label: "Todos os canais" },
  { value: "site", label: "Site COLLAB" },
  { value: "tiktok_shop", label: "TikTok Shop" },
] as const;

export function AdminChannelFilter({
  basePath,
  channel,
  filters = {},
}: {
  basePath: string;
  channel: SalesChannel | null;
  filters?: Record<string, string | string[] | undefined>;
}) {
  return (
    <nav aria-label="Canal de venda" className="flex flex-wrap gap-2">
      {salesChannels.map(({ value, label }) => {
        const query = new URLSearchParams();
        for (const [key, item] of Object.entries(filters)) {
          if (typeof item === "string" && item) query.set(key, item);
        }
        if (value) query.set("canal", value);
        return (
          <Link
            key={value ?? "all"}
            aria-current={channel === value ? "page" : undefined}
            className={
              channel === value ? "button-primary" : "button-secondary"
            }
            href={query.size ? `${basePath}?${query}` : basePath}
          >
            {label}
          </Link>
        );
      })}
    </nav>
  );
}

export interface AdminBreadcrumbItem {
  label: string;
  href?: string;
}

export function AdminBreadcrumbs({ items }: { items: AdminBreadcrumbItem[] }) {
  return (
    <nav aria-label="Caminho da página" className="text-xs text-muted">
      <ol className="flex flex-wrap items-center gap-2">
        {items.map((item, index) => (
          <li
            className="flex min-w-0 items-center gap-2 [overflow-wrap:anywhere]"
            key={item.href ?? item.label}
          >
            {index > 0 ? <span aria-hidden="true">/</span> : null}
            {item.href ? (
              <Link className="font-bold hover:text-brand" href={item.href}>
                {item.label}
              </Link>
            ) : (
              <span
                aria-current="page"
                className="min-w-0 truncate sm:whitespace-normal"
                title={item.label}
              >
                {item.label}
              </span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}

export function AdminPageHeader({
  title,
  meta,
  action,
}: {
  title: string;
  meta?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <header className="flex min-w-0 flex-wrap items-center justify-between gap-x-5 gap-y-3 rounded-2xl border border-brand/12 bg-surface px-4 py-3 max-[359px]:px-3 sm:px-5">
      <div className="min-w-0 flex-[1_1_15rem]">
        <h1 className="font-display text-xl leading-tight text-brand uppercase [overflow-wrap:anywhere] sm:text-[1.625rem] sm:tracking-wide">
          {title}
        </h1>
        {meta && (
          <div className="mt-1 text-xs text-muted [overflow-wrap:anywhere]">
            {meta}
          </div>
        )}
      </div>
      {action && (
        <div className="flex max-w-full flex-wrap items-center gap-2 max-[359px]:gap-1">
          {action}
        </div>
      )}
    </header>
  );
}

const headerIcons = {
  add: PlusIcon,
  edit: EditIcon,
  preview: EyeIcon,
  download: DownloadIcon,
  forward: ArrowRightIcon,
  back: ArrowRightIcon,
};

export function AdminHeaderLink({
  href,
  icon,
  primary = false,
  download = false,
  children,
}: {
  href: string;
  icon: keyof typeof headerIcons;
  primary?: boolean;
  download?: boolean;
  children: ReactNode;
}) {
  const Icon = headerIcons[icon];
  const className = `inline-flex min-h-11 items-center gap-1.5 rounded-full border px-2.5 py-2 text-xs font-bold transition-colors max-[359px]:px-1.5 sm:gap-2 sm:px-3.5 sm:text-sm ${
    primary
      ? "border-brand bg-brand text-cream hover:border-brand-hover hover:bg-brand-hover"
      : "border-brand/25 text-brand hover:border-brand hover:bg-brand/5"
  }`;
  const content = (
    <>
      <Icon
        className={`size-4 shrink-0${icon === "back" ? " rotate-180" : ""}`}
      />
      {children}
    </>
  );
  return download ? (
    <a className={className} download href={href}>
      {content}
    </a>
  ) : (
    <Link className={className} href={href}>
      {content}
    </Link>
  );
}

export function AdminMetricCard({
  label,
  value,
  note,
}: {
  label: string;
  value: number;
  note?: string;
}) {
  return (
    <article className="rounded-2xl border border-brand/12 bg-surface p-5">
      <p className="text-xs font-bold uppercase tracking-[0.12em] text-muted">
        {label}
      </p>
      <p className="mt-3 font-display text-4xl text-brand">{value}</p>
      {note ? (
        <p className="mt-2 text-xs leading-5 text-muted">{note}</p>
      ) : null}
    </article>
  );
}

export function AdminStatusBadge({
  status,
  label,
}: {
  status: "active" | "inactive" | "draft" | "published" | "archived" | "empty";
  label?: string;
}) {
  const labels = {
    active: "Ativo",
    inactive: "Inativo",
    draft: "Rascunho",
    published: "Publicado",
    archived: "Arquivado",
    empty: "Sem estoque",
  } as const;
  const styles =
    status === "published" || status === "active"
      ? "bg-success/10 text-success"
      : status === "empty" || status === "inactive"
        ? "bg-error/10 text-error"
        : "bg-brand/8 text-brand";

  return (
    <span
      className={`inline-flex rounded-full px-3 py-1 text-xs font-bold ${styles}`}
    >
      {label ?? labels[status]}
    </span>
  );
}

export function AdminEmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="rounded-2xl border border-dashed border-brand/25 bg-surface/70 p-6 text-center">
      <h2 className="font-display text-2xl text-brand">{title}</h2>
      {description && (
        <p className="mx-auto mt-2 max-w-xl text-sm leading-6 text-muted">
          {description}
        </p>
      )}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function AdminPagination({
  basePath,
  page,
  total,
  pageSize,
  query,
  status,
}: {
  basePath: string;
  page: number;
  total: number;
  pageSize: number;
  query?: string;
  status?: string | null;
}) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  if (totalPages <= 1) return null;

  function href(nextPage: number) {
    const parameters = new URLSearchParams();
    if (query) parameters.set("q", query);
    if (status) parameters.set("status", status);
    parameters.set("page", String(nextPage));
    return `${basePath}?${parameters.toString()}`;
  }

  return (
    <nav
      className="mt-6 flex items-center justify-between gap-3 text-sm"
      aria-label="Paginação"
    >
      {page > 1 ? (
        <Link className="button-secondary" href={href(page - 1)}>
          Anterior
        </Link>
      ) : (
        <span />
      )}
      <span className="text-muted">
        Página {page} de {totalPages}
      </span>
      {page < totalPages ? (
        <Link className="button-secondary" href={href(page + 1)}>
          Próxima
        </Link>
      ) : (
        <span />
      )}
    </nav>
  );
}

export function AdminLoadingState() {
  return (
    <div
      className="rounded-2xl border border-brand/12 bg-surface px-4 py-3"
      role="status"
    >
      <p className="animate-pulse text-sm font-bold text-brand">
        Carregando painel…
      </p>
    </div>
  );
}

export function AdminListFilters({
  action,
  query,
  status,
  statusOptions = [],
}: {
  action: string;
  query?: string;
  status?: string | null;
  statusOptions?: { value: string; label: string }[];
}) {
  return (
    <form
      action={action}
      className={`grid gap-3 rounded-2xl border border-brand/12 bg-surface p-4 ${statusOptions.length > 0 ? "sm:grid-cols-[minmax(0,1fr)_minmax(0,12rem)_auto]" : "sm:grid-cols-[minmax(0,1fr)_auto]"}`}
    >
      <label className="grid gap-1 text-xs font-bold text-muted">
        Buscar
        <input
          className="min-h-11 rounded-xl border border-border bg-background px-4 text-sm font-normal text-ink outline-none focus:border-brand"
          defaultValue={query}
          maxLength={120}
          name="q"
          placeholder="Nome, slug ou SKU"
          type="search"
        />
      </label>
      {statusOptions.length > 0 ? (
        <label className="grid gap-1 text-xs font-bold text-muted">
          Status
          <select
            className="min-h-11 rounded-xl border border-border bg-background px-4 text-sm font-normal text-ink outline-none focus:border-brand"
            defaultValue={status ?? ""}
            name="status"
          >
            <option value="">Todos</option>
            {statusOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <button className="button-primary self-end" type="submit">
        Filtrar
      </button>
    </form>
  );
}
