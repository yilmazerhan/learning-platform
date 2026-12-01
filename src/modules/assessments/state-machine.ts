/**
 * The gate in front of a section's quiz. Every change of a section's state
 * goes through `nextSectionState`; there is no second code path.
 *
 *   LOCKED ──all videos watched──▶ OPEN
 *
 * (Passing, running out of attempts and rewatching join in the quiz phase.)
 */
import { WorkflowError } from "@/server/http/handler";

export type SectionState = "LOCKED" | "OPEN" | "PASSED" | "REWATCH";
export type SectionEvent = "VIDEOS_WATCHED";

export function nextSectionState(
  from: SectionState,
  event: SectionEvent,
): SectionState {
  switch (event) {
    case "VIDEOS_WATCHED":
      // Already open or passed: watching more changes nothing.
      if (from === "LOCKED") return "OPEN";
      if (from === "OPEN" || from === "PASSED") return from;
      break;
  }
  throw new WorkflowError(
    `Bölüm "${from}" durumundayken "${event}" olayı işlenemez.`,
    "INVALID_TRANSITION",
  );
}
