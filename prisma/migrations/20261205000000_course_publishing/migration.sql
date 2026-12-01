-- AlterTable
ALTER TABLE "Course" ADD COLUMN     "publishedVersionId" UUID;

-- AlterTable
ALTER TABLE "CourseVersion" ADD COLUMN     "reviewNote" TEXT,
ADD COLUMN     "reviewedAt" TIMESTAMPTZ(6),
ADD COLUMN     "reviewedById" UUID,
ADD COLUMN     "submittedAt" TIMESTAMPTZ(6),
ADD COLUMN     "submittedById" UUID;

-- CreateIndex
CREATE UNIQUE INDEX "Course_publishedVersionId_key" ON "Course"("publishedVersionId");

-- Courses published before this migration: their current version is the live one.
UPDATE "Course" c
SET "publishedVersionId" = c."currentVersionId"
FROM "CourseVersion" v
WHERE v."id" = c."currentVersionId" AND v."status" = 'PUBLISHED';
