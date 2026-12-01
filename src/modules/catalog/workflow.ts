/**
 * The course-version state machine. Every status change of a version goes
 * through `nextStatus`; there is no second path. It is pure: who may perform
 * an action, and whether the content is ready, are checked by the caller.
 *
 *   DRAFT ──submit──▶ IN_REVIEW ──approve──▶ APPROVED ──publish──▶ PUBLISHED ──(a newer one is published)──▶ ARCHIVED
 *     ▲                  │  └──request changes──▶ CHANGES_REQUESTED ──submit──▶ IN_REVIEW
 *     └────withdraw──────┘
 *
 * With review switched off, DRAFT publishes directly and the middle states
 * are never entered (versions already in them can still be finished).
 */
import { WorkflowError } from "@/server/http/handler";
import type { CourseVersionDto } from "./types";

export type VersionStatus = CourseVersionDto["status"];

export const WORKFLOW_ACTIONS = [
  "SUBMIT",
  "WITHDRAW",
  "APPROVE",
  "REQUEST_CHANGES",
  "PUBLISH",
] as const;
export type WorkflowAction = (typeof WORKFLOW_ACTIONS)[number];

const OPEN_FOR_EDIT: readonly VersionStatus[] = ["DRAFT", "CHANGES_REQUESTED"];

/** The status `action` leads to, or a WorkflowError when it is not allowed from `from`. */
export function nextStatus(
  from: VersionStatus,
  action: WorkflowAction,
  reviewRequired: boolean,
): VersionStatus {
  switch (action) {
    case "SUBMIT":
      if (reviewRequired && OPEN_FOR_EDIT.includes(from)) return "IN_REVIEW";
      break;
    case "WITHDRAW":
      if (from === "IN_REVIEW") return "DRAFT";
      break;
    case "APPROVE":
      if (from === "IN_REVIEW") return "APPROVED";
      break;
    case "REQUEST_CHANGES":
      if (from === "IN_REVIEW") return "CHANGES_REQUESTED";
      break;
    case "PUBLISH":
      if (from === "APPROVED") return "PUBLISHED";
      if (!reviewRequired && OPEN_FOR_EDIT.includes(from)) return "PUBLISHED";
      break;
  }
  throw new WorkflowError(
    `Bu sürüm "${from}" durumundayken "${action}" yapılamaz.`,
    "INVALID_TRANSITION",
  );
}

/** Every action the machine accepts from `from`. */
export function actionsFrom(
  from: VersionStatus,
  reviewRequired: boolean,
): WorkflowAction[] {
  return WORKFLOW_ACTIONS.filter((a) => {
    try {
      nextStatus(from, a, reviewRequired);
      return true;
    } catch {
      return false;
    }
  });
}
