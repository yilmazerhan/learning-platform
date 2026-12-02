/**
 * The gate in front of a section's quiz. Every change of a section's state
 * goes through `nextSectionState`; there is no second code path.
 *
 *   LOCKED ──all videos watched──────────────▶ OPEN
 *   OPEN   ──passed──────────────────────────▶ PASSED
 *   OPEN   ──failed, no attempts left────────▶ REWATCH   (a new cycle begins)
 *   REWATCH──all videos watched again────────▶ OPEN      (attempts start over)
 *
 * A failed attempt with attempts left changes nothing: the section stays OPEN.
 * Watching more of an OPEN or PASSED section changes nothing either.
 */
import { WorkflowError } from "@/server/http/handler";

export type SectionState = "LOCKED" | "OPEN" | "PASSED" | "REWATCH";
export type SectionEvent =
  "VIDEOS_WATCHED" | "ATTEMPT_PASSED" | "ATTEMPTS_EXHAUSTED";

export function nextSectionState(
  from: SectionState,
  event: SectionEvent,
): SectionState {
  switch (event) {
    case "VIDEOS_WATCHED":
      if (from === "LOCKED" || from === "REWATCH") return "OPEN";
      return from; // OPEN or PASSED: nothing to do
    case "ATTEMPT_PASSED":
      if (from === "OPEN") return "PASSED";
      break;
    case "ATTEMPTS_EXHAUSTED":
      if (from === "OPEN") return "REWATCH";
      break;
  }
  throw new WorkflowError(
    `Bölüm "${from}" durumundayken "${event}" olayı işlenemez.`,
    "INVALID_TRANSITION",
  );
}

/** What a submitted attempt means for the section: passed, out of attempts, or nothing (try again). */
export function eventForAttempt(result: {
  passed: boolean;
  attemptNo: number;
  maxAttempts: number;
}): SectionEvent | null {
  if (result.passed) return "ATTEMPT_PASSED";
  if (result.attemptNo >= result.maxAttempts) return "ATTEMPTS_EXHAUSTED";
  return null;
}
