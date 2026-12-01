-- CreateEnum
CREATE TYPE "UserSource" AS ENUM ('LOCAL', 'DIRECTORY');

-- CreateEnum
CREATE TYPE "AuthMethod" AS ENUM ('LOCAL', 'LDAP', 'SAML');

-- CreateEnum
CREATE TYPE "DirectoryType" AS ENUM ('AD', 'LDAP');

-- CreateEnum
CREATE TYPE "DirectorySyncStatus" AS ENUM ('RUNNING', 'SUCCEEDED', 'FAILED');

-- AlterTable
ALTER TABLE "Group" ADD COLUMN     "externalId" TEXT,
ADD COLUMN     "source" "UserSource" NOT NULL DEFAULT 'LOCAL';

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "directoryDeactivatedAt" TIMESTAMPTZ(6),
ADD COLUMN     "externalId" TEXT,
ADD COLUMN     "managerId" UUID,
ADD COLUMN     "source" "UserSource" NOT NULL DEFAULT 'LOCAL',
ADD COLUMN     "username" CITEXT;

-- CreateTable
CREATE TABLE "AuthMethodSetting" (
    "method" "AuthMethod" NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "AuthMethodSetting_pkey" PRIMARY KEY ("method")
);

-- CreateTable
CREATE TABLE "DirectoryConnection" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "type" "DirectoryType" NOT NULL DEFAULT 'AD',
    "url" TEXT NOT NULL DEFAULT '',
    "startTls" BOOLEAN NOT NULL DEFAULT false,
    "caCertificate" TEXT,
    "bindDn" TEXT NOT NULL DEFAULT '',
    "bindPasswordEnc" TEXT,
    "userBase" TEXT NOT NULL DEFAULT '',
    "userFilter" TEXT NOT NULL DEFAULT '',
    "groupBase" TEXT NOT NULL DEFAULT '',
    "groupFilter" TEXT NOT NULL DEFAULT '',
    "attributeMap" JSONB NOT NULL DEFAULT '{}',
    "nestedGroups" BOOLEAN NOT NULL DEFAULT true,
    "syncIntervalMinutes" INTEGER NOT NULL DEFAULT 60,
    "updatedById" UUID,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "DirectoryConnection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DirectorySyncRun" (
    "id" BIGSERIAL NOT NULL,
    "startedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMPTZ(6),
    "dryRun" BOOLEAN NOT NULL,
    "trigger" TEXT NOT NULL,
    "status" "DirectorySyncStatus" NOT NULL DEFAULT 'RUNNING',
    "summary" JSONB,
    "error" TEXT,
    "startedBy" UUID,

    CONSTRAINT "DirectorySyncRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DirectorySyncRun_startedAt_idx" ON "DirectorySyncRun"("startedAt" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "Group_externalId_key" ON "Group"("externalId");

-- CreateIndex
CREATE UNIQUE INDEX "User_externalId_key" ON "User"("externalId");

-- CreateIndex
CREATE UNIQUE INDEX "User_username_key" ON "User"("username");

-- CreateIndex
CREATE INDEX "User_managerId_idx" ON "User"("managerId");

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_managerId_fkey" FOREIGN KEY ("managerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

