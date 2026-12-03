import { describe, expect, it } from "vitest";
import { WorkflowError } from "@/server/http/handler";
import {
  WORKFLOW_ACTIONS,
  actionsFrom,
  nextStatus,
  type VersionStatus,
} from "@/modules/catalog/workflow";

const STATUSES: VersionStatus[] = [
  "DRAFT",
  "IN_REVIEW",
  "CHANGES_REQUESTED",
  "APPROVED",
  "PUBLISHED",
  "ARCHIVED",
];

describe("with review required", () => {
  it("follows the full path to publication", () => {
    expect(nextStatus("DRAFT", "SUBMIT", true)).toBe("IN_REVIEW");
    expect(nextStatus("IN_REVIEW", "APPROVE", true)).toBe("APPROVED");
    expect(nextStatus("APPROVED", "PUBLISH", true)).toBe("PUBLISHED");
  });
  it("sends a version back and lets it be resubmitted", () => {
    expect(nextStatus("IN_REVIEW", "REQUEST_CHANGES", true)).toBe(
      "CHANGES_REQUESTED",
    );
    expect(nextStatus("CHANGES_REQUESTED", "SUBMIT", true)).toBe("IN_REVIEW");
  });
  it("lets the author withdraw from review", () => {
    expect(nextStatus("IN_REVIEW", "WITHDRAW", true)).toBe("DRAFT");
  });
  it("does not let a draft skip the review", () => {
    expect(() => nextStatus("DRAFT", "PUBLISH", true)).toThrow(WorkflowError);
    expect(() => nextStatus("CHANGES_REQUESTED", "PUBLISH", true)).toThrow(
      WorkflowError,
    );
    expect(() => nextStatus("IN_REVIEW", "PUBLISH", true)).toThrow(
      WorkflowError,
    );
  });
});

describe("with review off", () => {
  it("publishes a draft directly and never submits", () => {
    expect(nextStatus("DRAFT", "PUBLISH", false)).toBe("PUBLISHED");
    expect(() => nextStatus("DRAFT", "SUBMIT", false)).toThrow(WorkflowError);
  });
  it("can still finish a version that was already in review", () => {
    expect(nextStatus("IN_REVIEW", "APPROVE", false)).toBe("APPROVED");
    expect(nextStatus("APPROVED", "PUBLISH", false)).toBe("PUBLISHED");
  });
});

describe("closed states", () => {
  it("a published or archived version accepts no action", () => {
    for (const review of [true, false]) {
      for (const status of ["PUBLISHED", "ARCHIVED"] as const) {
        expect(actionsFrom(status, review)).toEqual([]);
      }
    }
  });
});

describe("exhaustively", () => {
  const allowed: Record<string, VersionStatus> = {
    "true:DRAFT:SUBMIT": "IN_REVIEW",
    "true:CHANGES_REQUESTED:SUBMIT": "IN_REVIEW",
    "true:IN_REVIEW:WITHDRAW": "DRAFT",
    "true:IN_REVIEW:APPROVE": "APPROVED",
    "true:IN_REVIEW:REQUEST_CHANGES": "CHANGES_REQUESTED",
    "true:APPROVED:PUBLISH": "PUBLISHED",
    "false:IN_REVIEW:WITHDRAW": "DRAFT",
    "false:IN_REVIEW:APPROVE": "APPROVED",
    "false:IN_REVIEW:REQUEST_CHANGES": "CHANGES_REQUESTED",
    "false:APPROVED:PUBLISH": "PUBLISHED",
    "false:DRAFT:PUBLISH": "PUBLISHED",
    "false:CHANGES_REQUESTED:PUBLISH": "PUBLISHED",
  };
  it("accepts exactly the listed transitions and rejects the rest", () => {
    for (const review of [true, false]) {
      for (const status of STATUSES) {
        for (const action of WORKFLOW_ACTIONS) {
          const expected = allowed[`${review}:${status}:${action}`];
          if (expected) {
            expect(nextStatus(status, action, review)).toBe(expected);
          } else {
            expect(
              () => nextStatus(status, action, review),
              `${review} ${status} ${action}`,
            ).toThrow(WorkflowError);
          }
        }
      }
    }
  });
});
