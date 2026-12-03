
-- CreateEnum
CREATE TYPE "EnrollmentSource" AS ENUM ('SELF', 'ASSIGNED');

-- CreateEnum
CREATE TYPE "EnrollmentStatus" AS ENUM ('ACTIVE', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ReminderKind" AS ENUM ('FIRST', 'FINAL', 'OVERDUE');

-- CreateTable
CREATE TABLE "Enrollment" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "courseId" UUID NOT NULL,
    "versionId" UUID NOT NULL,
    "source" "EnrollmentSource" NOT NULL,
    "assignedById" UUID,
    "dueAt" TIMESTAMPTZ(6),
    "status" "EnrollmentStatus" NOT NULL DEFAULT 'ACTIVE',
    "completedAt" TIMESTAMPTZ(6),
    "cancelledAt" TIMESTAMPTZ(6),
    "cancelledById" UUID,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "Enrollment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EnrollmentReminder" (
    "id" UUID NOT NULL,
    "enrollmentId" UUID NOT NULL,
    "kind" "ReminderKind" NOT NULL,
    "sentAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EnrollmentReminder_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Enrollment_userId_status_idx" ON "Enrollment"("userId", "status");

-- CreateIndex
CREATE INDEX "Enrollment_courseId_status_idx" ON "Enrollment"("courseId", "status");

-- CreateIndex
CREATE INDEX "Enrollment_status_dueAt_idx" ON "Enrollment"("status", "dueAt");

-- CreateIndex
CREATE INDEX "Enrollment_assignedById_idx" ON "Enrollment"("assignedById");

-- CreateIndex
CREATE UNIQUE INDEX "EnrollmentReminder_enrollmentId_kind_key" ON "EnrollmentReminder"("enrollmentId", "kind");

-- AddForeignKey
ALTER TABLE "Enrollment" ADD CONSTRAINT "Enrollment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Enrollment" ADD CONSTRAINT "Enrollment_assignedById_fkey" FOREIGN KEY ("assignedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Enrollment" ADD CONSTRAINT "Enrollment_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "Course"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Enrollment" ADD CONSTRAINT "Enrollment_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "CourseVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EnrollmentReminder" ADD CONSTRAINT "EnrollmentReminder_enrollmentId_fkey" FOREIGN KEY ("enrollmentId") REFERENCES "Enrollment"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- At most one live enrollment per person and course; a cancelled one may be replaced.
CREATE UNIQUE INDEX "Enrollment_user_course_live_key"
  ON "Enrollment"("userId", "courseId")
  WHERE "status" <> 'CANCELLED';

-- Turkish-aware search key: fold Turkish letters (including dotted/dotless i)
-- explicitly, then drop remaining accents and case. IMMUTABLE so it can back an index.
CREATE OR REPLACE FUNCTION tr_norm(text) RETURNS text
  LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT AS
$$ SELECT lower(public.unaccent('public.unaccent'::regdictionary,
     translate($1, 'ıİşŞğĞüÜöÖçÇ', 'iIsSgGuUoOcC'))) $$;

CREATE INDEX "CourseVersion_title_trgm_idx"
  ON "CourseVersion" USING GIN (tr_norm("title") gin_trgm_ops);
