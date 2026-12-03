-- One-time sign-in challenge shown after repeated failed sign-ins.
CREATE TABLE "LoginCaptcha" (
    "id" UUID NOT NULL,
    "answerHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMPTZ(6) NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LoginCaptcha_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "LoginCaptcha_expiresAt_idx" ON "LoginCaptcha"("expiresAt");
