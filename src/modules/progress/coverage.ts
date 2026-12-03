/**
 * Arithmetic on watched time. A lesson is "watched" when the seconds the
 * learner really played cover it; seconds are never counted twice, and a
 * report can claim no more than real time allows.
 */

export type Interval = [start: number, end: number];

/** Sorted, non-overlapping union. Touching intervals join. */
export function mergeIntervals(list: Interval[]): Interval[] {
  const sorted = list
    .filter(([s, e]) => Number.isFinite(s) && Number.isFinite(e) && e > s)
    .map(([s, e]): Interval => [s, e])
    .sort((a, b) => a[0] - b[0]);
  const out: Interval[] = [];
  for (const [s, e] of sorted) {
    const last = out[out.length - 1];
    if (last && s <= last[1]) last[1] = Math.max(last[1], e);
    else out.push([s, e]);
  }
  return out;
}

export function coveredLength(list: Interval[]): number {
  return mergeIntervals(list).reduce((n, [s, e]) => n + (e - s), 0);
}

export interface Accepted {
  intervals: Interval[];
  acceptedSec: number;
  /** Claimed seconds that real time did not allow, or that were malformed. */
  rejectedSec: number;
}

/**
 * Takes what a player claims and keeps what is plausible: well-formed, inside
 * the video, counted once, and no more than `budgetSec` in total (the real time
 * since the last report times the fastest playback speed, plus slack). Beyond
 * the budget the claim is cut, earliest seconds first.
 */
export function acceptClaim(
  claimed: Interval[],
  opts: { durationSec: number; budgetSec: number },
): Accepted {
  const claimedSec = claimed.reduce(
    (n, [s, e]) => n + (Number.isFinite(e - s) ? Math.max(0, e - s) : 0),
    0,
  );
  const clipped = mergeIntervals(
    claimed.map(([s, e]): Interval => [
      Math.max(0, s),
      Math.min(opts.durationSec, e),
    ]),
  );
  let budget = Math.max(0, opts.budgetSec);
  const intervals: Interval[] = [];
  let accepted = 0;
  for (const [s, e] of clipped) {
    if (budget <= 0) break;
    const take = Math.min(e - s, budget);
    intervals.push([s, s + take]);
    accepted += take;
    budget -= take;
  }
  return {
    intervals,
    acceptedSec: accepted,
    rejectedSec: Math.max(0, claimedSec - accepted),
  };
}

/** Whether covered time reaches the end of a lesson, to within `toleranceSec`. */
export function isComplete(
  coveredSec: number,
  durationSec: number,
  toleranceSec: number,
): boolean {
  return durationSec > 0 && coveredSec >= durationSec - toleranceSec;
}
