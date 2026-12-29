/**
 * Parses the `multipart/form-data` body of the logo upload: one small file
 * field, collected into memory (the size cap is far below anything that
 * warrants streaming to disk).
 */
import { Readable } from "node:stream";
import Busboy from "busboy";
import { FileRejectedError } from "@/server/http/handler";

export const MAX_LOGO_BYTES = 2 * 1024 * 1024;

export async function receiveLogoUpload(
  body: ReadableStream<Uint8Array> | null,
  contentType: string,
  limit: { maxBytes: number; tooLargeMessage: string } = {
    maxBytes: MAX_LOGO_BYTES,
    tooLargeMessage: "Logo dosyası en fazla 2 MB olabilir.",
  },
): Promise<Buffer> {
  if (!body) {
    throw new FileRejectedError("Dosya yüklenmedi.", "UPLOAD_FAILED");
  }
  return new Promise<Buffer>((resolve, reject) => {
    let settled = false;
    const done = (fn: () => void) => {
      if (settled) return;
      settled = true;
      fn();
    };
    let chunks: Buffer[] | null = null;
    let truncated = false;

    let bb: ReturnType<typeof Busboy>;
    try {
      bb = Busboy({
        headers: { "content-type": contentType },
        limits: { files: 1, fileSize: limit.maxBytes },
      });
    } catch {
      // Busboy refuses anything that is not multipart/form-data.
      done(() =>
        reject(new FileRejectedError("Dosya yüklenmedi.", "UPLOAD_FAILED")),
      );
      return;
    }
    bb.on("file", (_field, stream) => {
      const collected: Buffer[] = [];
      chunks = collected;
      stream.on("data", (c: Buffer) => collected.push(c));
      stream.on("limit", () => {
        truncated = true;
      });
    });
    bb.on("filesLimit", () =>
      done(() =>
        reject(
          new FileRejectedError(
            "Yalnızca tek dosya yüklenebilir.",
            "UPLOAD_FAILED",
          ),
        ),
      ),
    );
    bb.on("error", (err) =>
      done(() =>
        reject(
          err instanceof Error
            ? err
            : new FileRejectedError("Yükleme başarısız.", "UPLOAD_FAILED"),
        ),
      ),
    );
    bb.on("finish", () =>
      done(() => {
        if (truncated) {
          reject(
            new FileRejectedError(limit.tooLargeMessage, "FILE_TOO_LARGE"),
          );
        } else if (!chunks) {
          reject(new FileRejectedError("Dosya bulunamadı.", "UPLOAD_FAILED"));
        } else {
          resolve(Buffer.concat(chunks));
        }
      }),
    );
    Readable.fromWeb(body as never).pipe(bb);
  });
}
