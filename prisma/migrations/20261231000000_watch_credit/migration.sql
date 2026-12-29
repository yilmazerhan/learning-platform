-- Watch-time credit of an enrollment (token bucket): grows with real time, is
-- capped, and is spent by accepted watch claims.
ALTER TABLE "Enrollment" ADD COLUMN "watchCreditSec" DOUBLE PRECISION NOT NULL DEFAULT 0;
