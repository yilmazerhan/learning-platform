/**
 * The one place that decides whether a caller-supplied "return to" path may
 * be redirected to. Only a same-origin path (plus query and fragment) is
 * ever returned; anything else — absolute URLs, `//host`, backslash and
 * control-character tricks that browsers normalise into another host —
 * collapses to "/". SECURITY.md (open redirect).
 */

// Backslash and C0/DEL controls: WHATWG URL parsing turns `\` into `/` and
// drops tab/CR/LF, so `/\evil.example` and `/<TAB>/evil.example` become
// `//evil.example` after the check a naive startsWith("//") would have made.
const FORBIDDEN_CHARACTERS = /[\\\u0000-\u001f\u007f]/;

export function safeRedirectPath(
  input: string | null | undefined,
  baseUrl: string,
): string {
  if (typeof input !== "string") return "/";
  if (!input.startsWith("/") || input.startsWith("//")) return "/";
  if (FORBIDDEN_CHARACTERS.test(input)) return "/";

  let resolved: URL;
  let base: URL;
  try {
    base = new URL(baseUrl);
    resolved = new URL(input, base);
  } catch {
    return "/";
  }
  if (resolved.origin !== base.origin) return "/";
  return `${resolved.pathname}${resolved.search}${resolved.hash}`;
}
