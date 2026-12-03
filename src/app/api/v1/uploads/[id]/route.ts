import { NotReadyError, protectedHandler } from "@/server/http/handler";
import { abortUpload, appendChunk, getUploadSession } from "@/modules/media";

/** Where the server's copy stands, so an interrupted client knows which offset to resume from. */
export const GET = protectedHandler(
  { permission: "COURSE_EDIT" },
  async ({ authz, params }) => ({
    data: await getUploadSession(authz, params.id),
  }),
);

/**
 * One chunk at `?offset=N` (raw bytes). Applied only if N equals what the
 * server already holds; otherwise 409 and the client resumes from GET.
 */
export const PUT = protectedHandler(
  { permission: "COURSE_EDIT" },
  async ({ authz, params, request }) => {
    const offset = Number(request.nextUrl.searchParams.get("offset"));
    if (!Number.isSafeInteger(offset) || offset < 0) {
      throw new NotReadyError("offset geçersiz.", [
        { field: "offset", message: "Negatif olmayan bir tam sayı olmalı." },
      ]);
    }
    const length = request.headers.get("content-length");
    return {
      data: await appendChunk(
        authz,
        params.id,
        offset,
        request.body,
        length === null ? null : Number(length),
      ),
    };
  },
);

export const DELETE = protectedHandler(
  { permission: "COURSE_EDIT" },
  async ({ authz, params }) => {
    await abortUpload(authz, params.id);
    return { data: { success: true } };
  },
);
