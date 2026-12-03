import {
  ApiError,
  CSRF_COOKIE_NAME,
  deleteJson,
  getCsrfToken,
  getJson,
  postJson,
  unexpectedResponse,
} from "./api-client";

export interface UploadSessionInfo {
  id: string;
  sizeBytes: number;
  receivedBytes: number;
  chunkBytes: number;
  status: "OPEN" | "COMPLETE" | "ABORTED";
  videoId: string | null;
}

const opts = { csrfCookieName: CSRF_COOKIE_NAME };
const MAX_RETRIES = 4;

/** Sends one chunk with progress; resolves with the server's session state. */
function putChunk(
  sessionId: string,
  offset: number,
  chunk: Blob,
  onBytes: (sent: number) => void,
  signal: AbortSignal,
): Promise<UploadSessionInfo> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", `/api/v1/uploads/${sessionId}?offset=${offset}`);
    xhr.withCredentials = true;
    const token = getCsrfToken(CSRF_COOKIE_NAME);
    if (token) xhr.setRequestHeader("X-CSRF-Token", token);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onBytes(e.loaded);
    };
    xhr.onload = () => {
      try {
        const json = JSON.parse(xhr.responseText);
        if (xhr.status >= 200 && xhr.status < 300) resolve(json.data);
        else reject(new ApiError(json.error));
      } catch {
        // Not the JSON envelope (a proxy's error page, for instance): keep the HTTP status.
        reject(unexpectedResponse(xhr.status, xhr.responseURL));
      }
    };
    xhr.onerror = () =>
      reject(new ApiError({ code: "NETWORK", message: "Bağlantı koptu." }));
    signal.addEventListener("abort", () => {
      xhr.abort();
      reject(
        new ApiError({ code: "ABORTED", message: "Yükleme iptal edildi." }),
      );
    });
    xhr.send(chunk);
  });
}

/**
 * Uploads `file` in chunks. After a dropped connection or an offset mismatch it
 * asks the server how much it holds and continues from there, so a flaky
 * network never restarts a multi-gigabyte upload.
 */
export async function uploadVideo(
  lessonId: string,
  file: File,
  onProgress: (fraction: number) => void,
  signal: AbortSignal,
): Promise<{ videoId: string }> {
  const session = await postJson<UploadSessionInfo>(
    "/api/v1/uploads",
    { lessonId, filename: file.name, sizeBytes: file.size },
    opts,
  );
  let received = session.receivedBytes;
  let failures = 0;

  while (received < file.size) {
    const end = Math.min(received + session.chunkBytes, file.size);
    try {
      const state = await putChunk(
        session.id,
        received,
        file.slice(received, end),
        (sent) => onProgress((received + sent) / file.size),
        signal,
      );
      received = state.receivedBytes;
      failures = 0;
      onProgress(received / file.size);
    } catch (err) {
      if (signal.aborted) {
        await deleteJson(`/api/v1/uploads/${session.id}`, opts).catch(
          () => undefined,
        );
        throw err;
      }
      const retryable =
        err instanceof ApiError &&
        (err.code === "NETWORK" ||
          err.code === "INVALID_TRANSITION" ||
          err.code === "UPLOAD_FAILED" ||
          err.code.startsWith("HTTP_5")); // a proxy hiccup (502/503/504) is worth another try
      if (!retryable || ++failures > MAX_RETRIES) throw err;
      await new Promise((r) => setTimeout(r, 500 * 2 ** failures));
      // Resume from whatever the server actually holds.
      received = (
        await getJson<UploadSessionInfo>(`/api/v1/uploads/${session.id}`)
      ).receivedBytes;
    }
  }

  const done = await postJson<{ videoId: string }>(
    `/api/v1/uploads/${session.id}/complete`,
    {},
    opts,
  );
  return { videoId: done.videoId };
}
