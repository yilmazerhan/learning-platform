import { NextResponse } from "next/server";
import { protectedHandler } from "@/server/http/handler";
import { renderTemplatePreview } from "@/modules/certificates";

/**
 * A sample certificate with the saved wording and background. Nothing is
 * stored. Sent as a download: the page CSP's `object-src 'none'` stops
 * browsers' built-in PDF viewers from showing it inline.
 */
export const GET = protectedHandler(
  { permission: "SETTINGS_VIEW" },
  async () => {
    const pdf = await renderTemplatePreview();
    return {
      raw: new NextResponse(new Uint8Array(pdf), {
        headers: {
          "Content-Type": "application/pdf",
          "Content-Length": String(pdf.length),
          "Content-Disposition":
            'attachment; filename="sertifika-onizleme.pdf"',
          "Cache-Control": "private, no-store",
        },
      }),
    };
  },
);
