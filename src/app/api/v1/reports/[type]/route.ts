import { NextResponse } from "next/server";
import { z } from "zod";
import { toCsv } from "@/server/http/csv";
import {
  NotFoundError,
  NotReadyError,
  protectedHandler,
} from "@/server/http/handler";
import { REPORT_TYPES, runReport, type ReportType } from "@/modules/reports";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const query = z.object({
  courseId: z.string().uuid().optional(),
  userId: z.string().uuid().optional(),
  q: z.string().max(100).optional(),
  status: z.string().max(30).optional(),
  from: day.optional(),
  to: day.optional(),
  format: z.enum(["json", "csv"]).default("json"),
});

/** `?format=json|csv` plus filters. Scope (all courses or one's own) is applied in the module. */
export const GET = protectedHandler(
  { permission: "REPORT_VIEW" },
  async ({ authz, params, request }) => {
    if (!REPORT_TYPES.includes(params.type as ReportType))
      throw new NotFoundError();
    const check = query.safeParse(
      Object.fromEntries(request.nextUrl.searchParams),
    );
    if (!check.success) {
      throw new NotReadyError(
        "Rapor filtresi geçersiz.",
        check.error.issues.map((i) => ({
          field: i.path.join("."),
          message: i.message,
        })),
      );
    }
    const parsed = check.data;
    const result = await runReport(
      authz,
      params.type as ReportType,
      {
        courseId: parsed.courseId,
        userId: parsed.userId,
        q: parsed.q,
        status: parsed.status,
        from: parsed.from ? new Date(`${parsed.from}T00:00:00Z`) : undefined,
        to: parsed.to ? new Date(`${parsed.to}T23:59:59Z`) : undefined,
      },
      parsed.format,
    );
    if (parsed.format === "csv") {
      return {
        raw: new NextResponse(toCsv(result.rows, result.columns), {
          headers: {
            "Content-Type": "text/csv; charset=utf-8",
            "Content-Disposition": `attachment; filename="rapor-${result.type}.csv"`,
            "Cache-Control": "private, no-store",
          },
        }),
      };
    }
    return { data: result };
  },
);
