/** `decodeURIComponent` that never throws: a malformed `%` sequence comes back as typed, so the lookup that follows simply finds nothing. */
export function safeDecodeURIComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}
