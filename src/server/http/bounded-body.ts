/**
 * Reads a request body up to a hard byte cap, without trusting the
 * `Content-Length` header: that header is client-supplied and can be
 * absent, wrong, or omitted entirely (e.g. chunked transfer-encoding), in
 * which case `request.formData()` / `request.text()` would still buffer
 * an arbitrarily large body before any size check runs. This reads the
 * stream directly and aborts as soon as more than `maxBytes` has arrived,
 * so the cap holds regardless of what the client claims.
 */
export class BodyTooLargeError extends Error {
  constructor() {
    super("Request body exceeds the allowed size.");
  }
}

export async function readBoundedText(
  request: Request,
  maxBytes: number,
): Promise<string> {
  const body = request.body;
  if (!body) return "";

  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new BodyTooLargeError();
    }
    chunks.push(value);
  }
  const buffer = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    buffer.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder("utf-8").decode(buffer);
}

/**
 * The SAML HTTP-POST binding always submits an
 * `application/x-www-form-urlencoded` form; parsing it ourselves after a
 * bounded read avoids handing an uncapped stream to `request.formData()`.
 */
export async function readBoundedUrlEncodedForm(
  request: Request,
  maxBytes: number,
): Promise<URLSearchParams> {
  const text = await readBoundedText(request, maxBytes);
  return new URLSearchParams(text);
}
