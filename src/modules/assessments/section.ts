/**
 * The one place a section's state changes. It reads the current state, asks
 * the state machine for the next one, writes it, audits it, and finishes the
 * course when the last section is passed.
 */
import type { Prisma } from "@/generated/prisma/client";
import { writeAudit } from "@/modules/audit";
import {
  nextSectionState,
  type SectionEvent,
  type SectionState,
} from "./state-machine";

type Tx = Prisma.TransactionClient;

const AUDIT: Partial<Record<SectionState, string>> = {
  OPEN: "SECTION_UNLOCKED",
  PASSED: "SECTION_PASSED",
  REWATCH: "SECTION_REWATCH_REQUIRED",
};

export interface SectionTransition {
  from: SectionState;
  state: SectionState;
  cycle: number;
  changed: boolean;
  courseCompleted: boolean;
}

export async function applySectionEvent(
  tx: Tx,
  input: {
    enrollmentId: string;
    sectionId: string;
    event: SectionEvent;
    actorId: string;
    now?: Date;
  },
): Promise<SectionTransition> {
  const now = input.now ?? new Date();
  const key = {
    enrollmentId_sectionId: {
      enrollmentId: input.enrollmentId,
      sectionId: input.sectionId,
    },
  };
  const row = await tx.sectionProgress.findUnique({ where: key });
  const from = row?.state ?? "LOCKED";
  const cycle = row?.cycle ?? 1;
  const state = nextSectionState(from, input.event);
  if (state === from) {
    return { from, state, cycle, changed: false, courseCompleted: false };
  }
  // Running out of attempts starts a new cycle: the videos are watched, and the
  // attempts counted, from scratch, while the old records stay under the old number.
  const nextCycle = state === "REWATCH" ? cycle + 1 : cycle;
  await tx.sectionProgress.upsert({
    where: key,
    create: {
      enrollmentId: input.enrollmentId,
      sectionId: input.sectionId,
      state,
      cycle: nextCycle,
      unlockedAt: state === "OPEN" ? now : null,
    },
    update: {
      state,
      cycle: nextCycle,
      ...(state === "OPEN" ? { unlockedAt: now } : {}),
    },
  });
  await writeAudit(
    {
      actorId: input.actorId,
      action: AUDIT[state] ?? "SECTION_STATE_CHANGED",
      entityType: "Section",
      entityId: input.sectionId,
      metadata: {
        enrollmentId: input.enrollmentId,
        from,
        to: state,
        cycle: nextCycle,
      },
    },
    tx,
  );
  const courseCompleted =
    state === "PASSED" &&
    (await completeEnrollmentIfDone(
      tx,
      input.enrollmentId,
      input.actorId,
      now,
    ));
  return { from, state, cycle: nextCycle, changed: true, courseCompleted };
}

/**
 * Marks the enrollment completed when every section is done: its quiz passed,
 * or — for a section published without a quiz — all its lessons watched.
 */
export async function completeEnrollmentIfDone(
  tx: Tx,
  enrollmentId: string,
  actorId: string,
  now: Date = new Date(),
): Promise<boolean> {
  const enrollment = await tx.enrollment.findUnique({
    where: { id: enrollmentId },
    select: { status: true, versionId: true },
  });
  if (!enrollment || enrollment.status !== "ACTIVE") return false;
  const sections = await tx.section.findMany({
    where: { versionId: enrollment.versionId },
    select: {
      id: true,
      quiz: { select: { id: true } },
      lessons: { select: { id: true } },
    },
  });
  if (sections.length === 0) return false;
  const states = await tx.sectionProgress.findMany({
    where: { enrollmentId },
    select: { sectionId: true, state: true, cycle: true },
  });
  for (const s of sections) {
    const row = states.find((x) => x.sectionId === s.id);
    if (s.quiz) {
      if (row?.state !== "PASSED") return false;
    } else {
      const done = await tx.lessonProgress.count({
        where: {
          enrollmentId,
          cycle: row?.cycle ?? 1,
          completed: true,
          lessonId: { in: s.lessons.map((l) => l.id) },
        },
      });
      if (done !== s.lessons.length) return false;
    }
  }
  await tx.enrollment.update({
    where: { id: enrollmentId },
    data: { status: "COMPLETED", completedAt: now },
  });
  // The worker issues the certificate; the key makes a repeat harmless.
  await tx.backgroundJob.create({
    data: {
      type: "CERTIFICATE_RENDER",
      payload: { enrollmentId },
      idempotencyKey: `certificate:${enrollmentId}`,
    },
  });
  await writeAudit(
    {
      actorId,
      action: "ENROLLMENT_COMPLETED",
      entityType: "Enrollment",
      entityId: enrollmentId,
      metadata: { versionId: enrollment.versionId },
    },
    tx,
  );
  return true;
}
