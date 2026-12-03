import type { SectionQuizStatusDto } from "@/modules/assessments";

export interface LearningLessonDto {
  id: string;
  title: string;
  description: string;
  videoId: string | null;
  durationSec: number | null;
  /** Share of the lesson watched so far, 0–100. */
  percent: number;
  completed: boolean;
  /** Where the player starts: the last position, or 0 for a finished lesson. */
  startAt: number;
  /** The furthest second already watched; the player will not let a learner jump past it. */
  furthest: number;
  subtitles: { language: string; label: string }[];
}

export interface LearningSectionDto {
  id: string;
  title: string;
  state: "LOCKED" | "OPEN" | "PASSED" | "REWATCH";
  /** How many times the section has been sent back to the videos, plus one. */
  cycle: number;
  /** null: this section has no quiz. */
  quiz: SectionQuizStatusDto | null;
  lessons: LearningLessonDto[];
}

export interface LearningDto {
  enrollment: {
    id: string;
    status: "ACTIVE" | "COMPLETED";
    dueAt: string | null;
    versionNumber: number;
  };
  course: {
    id: string;
    title: string;
    description: string;
    outcomes: string[];
    passRate: number;
  };
  sections: LearningSectionDto[];
  /** The lesson to open: the one last watched and unfinished, else the first unfinished. */
  continueLessonId: string | null;
  /** Finished lessons over all lessons, 0–100. */
  progressPercent: number;
  signalIntervalSec: number;
  maxRate: number;
}

export interface WatchResultDto {
  sessionId: string;
  lessonId: string;
  coveredSec: number;
  durationSec: number;
  percent: number;
  completed: boolean;
  /** The section's gate after this report, and whether this report opened it. */
  sectionState: "LOCKED" | "OPEN" | "PASSED" | "REWATCH";
  sectionUnlocked: boolean;
  courseProgressPercent: number;
}
