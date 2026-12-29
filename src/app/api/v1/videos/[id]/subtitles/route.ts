import { FileRejectedError, protectedHandler } from "@/server/http/handler";
import { MAX_SUBTITLE_BYTES, putSubtitle } from "@/modules/media";

/** `?language=tr&label=Türkçe`, body is the .vtt text. Replaces that language's track. */
export const PUT = protectedHandler(
  { permission: "COURSE_EDIT" },
  async ({ authz, params, request }) => {
    const language = request.nextUrl.searchParams.get("language") ?? "";
    const label = request.nextUrl.searchParams.get("label") ?? language;
    const content = Buffer.from(await request.arrayBuffer());
    if (content.length === 0) {
      throw new FileRejectedError("Dosya boş.", "UPLOAD_FAILED");
    }
    if (content.length > MAX_SUBTITLE_BYTES) {
      throw new FileRejectedError(
        "Altyazı dosyası en fazla 1 MB olabilir.",
        "FILE_TOO_LARGE",
      );
    }
    return {
      data: await putSubtitle(authz, params.id, { language, label, content }),
    };
  },
);
