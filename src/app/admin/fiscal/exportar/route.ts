import { AdminOperationError } from "@/lib/admin/types";
import { requireAdminSession } from "@/lib/server/auth-session";
import { fiscalService } from "@/lib/server/fiscal";

export async function GET() {
  await requireAdminSession();
  try {
    const csv = await fiscalService.exportAccountingCsv();
    return new Response(csv, {
      status: 200,
      headers: {
        "Cache-Control": "private, no-store, max-age=0",
        "Content-Disposition":
          'attachment; filename="collab-conferencia-fiscal.csv"',
        "Content-Type": "text/csv; charset=utf-8",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    if (error instanceof AdminOperationError) {
      return new Response("Exportação fiscal indisponível.", {
        status: 409,
        headers: { "Cache-Control": "no-store" },
      });
    }
    return new Response("Não foi possível preparar a exportação.", {
      status: 500,
      headers: { "Cache-Control": "no-store" },
    });
  }
}
