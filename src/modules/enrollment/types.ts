export interface EnrollmentDto {
  id: string;
  courseId: string;
  courseTitle: string;
  versionNumber: number;
  source: "SELF" | "ASSIGNED";
  status: "ACTIVE" | "COMPLETED" | "CANCELLED";
  dueAt: string | null;
  /** Finished lessons over all lessons, 0–100. */
  progressPercent: number;
  /** Active, has a due date, and it has passed. */
  overdue: boolean;
  assignedByName: string | null;
  createdAt: string;
  completedAt: string | null;
}

export interface AssignmentRowDto extends EnrollmentDto {
  userId: string;
  userName: string;
  userEmail: string;
}

export interface AssignResultDto {
  assigned: { enrollmentId: string; userId: string; userName: string }[];
  skipped: {
    userId: string;
    userName: string;
    reason: "INACTIVE" | "ALREADY_ENROLLED";
  }[];
}

export interface AssigneeSearchDto {
  users: { id: string; displayName: string; email: string }[];
  groups: { id: string; name: string; memberCount: number }[];
}

export interface HomeFeedDto {
  /** Active assignments, soonest due date first (overdue first of all). */
  assigned: EnrollmentDto[];
  /** Active enrollments the person chose themselves. */
  inProgress: EnrollmentDto[];
  completed: EnrollmentDto[];
  newCourses: {
    id: string;
    title: string;
    level: "BEGINNER" | "INTERMEDIATE" | "ADVANCED";
    categoryName: string | null;
  }[];
}
