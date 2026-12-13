import { formatMetaCatalogCsv } from "@/lib/catalog/meta-catalog";
import { requireAdminSession } from "@/lib/server/auth-session";
import { getMetaCatalogExport } from "@/lib/server/meta-catalog";

const privateHeaders = { "Cache-Control": "private, no-store, max-age=0" };

export async function GET() {
  await requireAdminSession();
  try {
    const catalog = await getMetaCatalogExport();
    if (catalog.state === "blocked" || catalog.rows.length === 0) {
      return new Response(
        catalog.state === "blocked" ? catalog.reason : "Nenhum SKU elegível.",
        { status: 409, headers: privateHeaders },
      );
    }
    return new Response(formatMetaCatalogCsv(catalog.rows), {
      headers: {
        ...privateHeaders,
        "Content-Disposition":
          'attachment; filename="collab-catalogo-meta.csv"',
        "Content-Type": "text/csv; charset=utf-8",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return new Response("Não foi possível preparar o catálogo para a Meta.", {
      status: 500,
      headers: privateHeaders,
    });
  }
}
