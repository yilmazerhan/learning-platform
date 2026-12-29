import { setTimeout as sleep } from "node:timers/promises";

/**
 * Waits until at least `minMs` have passed since `startedAt` (a Date.now()
 * reading). Used where a response must not reveal, by how long it took, which
 * of two branches ran (an account that exists or not).
 */
export async function holdUntil(
  startedAt: number,
  minMs: number,
): Promise<void> {
  const wait = minMs - (Date.now() - startedAt);
  if (wait > 0) await sleep(wait);
}
