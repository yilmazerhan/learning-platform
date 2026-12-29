export interface LessonVideoDto {
  id: string;
  status: "UPLOADED" | "PROCESSING" | "READY" | "FAILED";
  progressPercent: number;
  durationSec: number | null;
  originalName: string;
  error: string | null;
}

export interface LessonDto {
  id: string;
  video: LessonVideoDto | null;
  lessonKey: string;
  position: number;
  title: string;
  description: string;
  kind: "VIDEO";
}

export interface SectionQuizSummaryDto {
  id: string;
  questionCount: number;
  /** The override; null = the course's pass mark. */
  passRate: number | null;
  maxAttempts: number | null;
}

export interface SectionDto {
  id: string;
  position: number;
  title: string;
  lessons: LessonDto[];
  quiz: SectionQuizSummaryDto | null;
}

export interface VisibilityRuleDto {
  kind: "DEPARTMENT" | "GROUP";
  targetId: string;
  label: string;
}

export interface CourseVersionDto {
  id: string;
  number: number;
  status:
    | "DRAFT"
    | "IN_REVIEW"
    | "CHANGES_REQUESTED"
    | "APPROVED"
    | "PUBLISHED"
    | "ARCHIVED";
  title: string;
  description: string;
  outcomes: string[];
  level: "BEGINNER" | "INTERMEDIATE" | "ADVANCED";
  passRate: number;
  restricted: boolean;
  rules: VisibilityRuleDto[];
}

export interface PersonDto {
  id: string;
  displayName: string;
  email: string;
}

export interface CourseDetailDto {
  id: string;
  status: "ACTIVE" | "ARCHIVED";
  categoryId: string | null;
  owner: PersonDto;
  instructors: PersonDto[];
  version: CourseVersionDto;
  sections: SectionDto[];
  /** Whether the version's status allows content changes (drafts only). */
  editable: boolean;
  /** Whether the course can still be deleted outright (never published). */
  deletable: boolean;
}

export interface CourseSummaryDto {
  id: string;
  title: string;
  status: "ACTIVE" | "ARCHIVED";
  versionStatus: CourseVersionDto["status"];
  categoryName: string | null;
  ownerName: string;
  sectionCount: number;
  lessonCount: number;
  updatedAt: string;
  canEdit: boolean;
  canDelete: boolean;
}

export interface CategoryDto {
  id: string;
  key: string;
  name: string;
  position: number;
  /** Courses filed under it (all statuses). */
  courseCount: number;
}
