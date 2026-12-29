import { NotFoundError } from "./handler";

/** `decodeURIComponent` that never throws: a malformed `%` sequence comes back as typed, so the lookup that follows simply finds nothing. */
export function safeDecodeURIComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * A numeric id from a path (`BigInt` keys such as jobs and sync runs). Anything
 * that is not a plain number cannot name a record: it is "not found", not a crash.
 */
export function bigintParam(value: string | undefined): bigint {
  if (!value || !/^\d{1,18}$/.test(value)) throw new NotFoundError();
  return BigInt(value);
}
