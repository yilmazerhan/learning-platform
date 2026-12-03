import { describe, expect, it } from "vitest";
import { WorkflowError } from "@/server/http/handler";
import {
  eventForAttempt,
  nextSectionState,
  type SectionEvent,
  type SectionState,
} from "@/modules/assessments/state-machine";

const STATES: SectionState[] = ["LOCKED", "OPEN", "PASSED", "REWATCH"];
const EVENTS: SectionEvent[] = [
  "VIDEOS_WATCHED",
  "ATTEMPT_PASSED",
  "ATTEMPTS_EXHAUSTED",
];

describe("every transition", () => {
  it("LOCKED → OPEN when all videos are watched", () => {
    expect(nextSectionState("LOCKED", "VIDEOS_WATCHED")).toBe("OPEN");
  });
  it("OPEN → PASSED when an attempt passes", () => {
    expect(nextSectionState("OPEN", "ATTEMPT_PASSED")).toBe("PASSED");
  });
  it("OPEN → REWATCH when the attempts run out", () => {
    expect(nextSectionState("OPEN", "ATTEMPTS_EXHAUSTED")).toBe("REWATCH");
  });
  it("REWATCH → OPEN when the videos are watched again", () => {
    expect(nextSectionState("REWATCH", "VIDEOS_WATCHED")).toBe("OPEN");
  });
  it("watching more of an open or passed section changes nothing", () => {
    expect(nextSectionState("OPEN", "VIDEOS_WATCHED")).toBe("OPEN");
    expect(nextSectionState("PASSED", "VIDEOS_WATCHED")).toBe("PASSED");
  });
});

describe("every refusal", () => {
  const allowed = new Set([
    "LOCKED:VIDEOS_WATCHED",
    "OPEN:VIDEOS_WATCHED",
    "PASSED:VIDEOS_WATCHED",
    "REWATCH:VIDEOS_WATCHED",
    "OPEN:ATTEMPT_PASSED",
    "OPEN:ATTEMPTS_EXHAUSTED",
  ]);
  for (const state of STATES) {
    for (const event of EVENTS) {
      if (allowed.has(`${state}:${event}`)) continue;
      it(`${event} is refused while ${state}`, () => {
        expect(() => nextSectionState(state, event)).toThrow(WorkflowError);
      });
    }
  }
});

describe("what an attempt means", () => {
  it("a pass is a pass, whatever the attempt number", () => {
    expect(
      eventForAttempt({ passed: true, attemptNo: 1, maxAttempts: 3 }),
    ).toBe("ATTEMPT_PASSED");
    expect(
      eventForAttempt({ passed: true, attemptNo: 3, maxAttempts: 3 }),
    ).toBe("ATTEMPT_PASSED");
  });
  it("a failure with attempts left changes nothing", () => {
    expect(
      eventForAttempt({ passed: false, attemptNo: 1, maxAttempts: 3 }),
    ).toBeNull();
    expect(
      eventForAttempt({ passed: false, attemptNo: 2, maxAttempts: 3 }),
    ).toBeNull();
  });
  it("the failure that uses the last attempt sends the learner back to the videos", () => {
    expect(
      eventForAttempt({ passed: false, attemptNo: 3, maxAttempts: 3 }),
    ).toBe("ATTEMPTS_EXHAUSTED");
    expect(
      eventForAttempt({ passed: false, attemptNo: 1, maxAttempts: 1 }),
    ).toBe("ATTEMPTS_EXHAUSTED");
  });
});
