/**
 * Password login — AUTHENTICATION.md. One entry point for both password
 * methods: a user's `source` decides how the password is checked (local
 * Argon2id hash, or a bind against the directory). Rate limiting and
 * lockout are durable (PostgreSQL), so they survive a restart and are
 * shared across replicas.
 *
 * LMS's lockout threshold for directory users is deliberately lower than
 * the directory's own, so repeated wrong passwords typed into LMS lock the
 * LMS account first and never lock the person's directory account.
 */
import { createHmac } from "node:crypto";
import { prisma } from "@/server/db";
import { config } from "@/server/config";
import { holdUntil } from "@/server/http/min-duration";
import { writeAudit } from "@/modules/audit";
import type { User } from "@/generated/prisma/client";
import {
  bindAsUser,
  DirectoryUnavailableError,
  loadConnectionConfig,
} from "@/modules/directory";
import { getAuthMethods } from "@/modules/auth/methods";
import { captchaRequiredFor, consumeCaptcha } from "@/modules/auth/captcha";
import { hashPassword, needsRehash, verifyPassword } from "./password";
import {
  AccountLockedError,
  AuthMethodDisabledError,
  LoginUnavailableError,
  InvalidCredentialsError,
  ProviderMismatchError,
  RateLimitedError,
  CaptchaRequiredError,
} from "./errors";

export interface LoginInput {
  /** E-mail address or directory username. */
  identifier: string;
  password: string;
  /** Answer to the CAPTCHA, asked for after repeated failures. */
  captcha?: { id?: string; answer?: string };
  ipAddress?: string | null;
  userAgent?: string | null;
}

/** A fixed-parameter hash verified against on an unknown email so response
 * timing doesn't reveal account existence. Computed once per process. */
let dummyHashPromise: Promise<string> | undefined;
function getDummyHash(): Promise<string> {
  if (!dummyHashPromise) {
    dummyHashPromise = hashPassword("timing-safety-placeholder-password");
  }
  return dummyHashPromise;
}

/**
 * The attempt row is written *before* the password is checked, so parallel
 * guesses all count against the limit instead of racing on a stale read;
 * `settleAttempt` fills in the outcome afterwards.
 */
async function beginAttempt(input: {
  email: string;
  ipAddress?: string | null;
  userAgent?: string | null;
}): Promise<bigint> {
  const row = await prisma.loginAttempt.create({
    data: {
      email: input.email,
      successful: false,
      reason: "PENDING",
      ipAddress: input.ipAddress ?? undefined,
      userAgent: input.userAgent ? input.userAgent.slice(0, 512) : undefined,
    },
    select: { id: true },
  });
  return row.id;
}

async function settleAttempt(
  id: bigint,
  outcome: { userId?: string | null; successful: boolean; reason?: string },
) {
  await prisma.loginAttempt.update({
    where: { id },
    data: {
      userId: outcome.userId ?? undefined,
      successful: outcome.successful,
      reason: outcome.reason ?? null,
    },
  });
}

/**
 * Counts the attempt just written too, hence `>`. Only attempts that did not
 * succeed count (an in-flight one is still unsettled, so it does too): a
 * person who signs in correctly must never be held back by earlier successful
 * sign-ins from the same address, which is the normal picture behind an office
 * NAT or a proxy. The limit is per (email, address); a separate, wider limit
 * per address alone stops one machine spraying many accounts without locking
 * a whole office out over a few typos. The per-account lockout is what stops a
 * distributed guess.
 */
async function isRateLimited(
  email: string,
  ipAddress?: string | null,
): Promise<boolean> {
  const windowStart = new Date(
    Date.now() - config.RATE_LIMIT_AUTH_WINDOW_MINUTES * 60_000,
  );
  const [byEmail, byIp] = await Promise.all([
    prisma.loginAttempt.count({
      where: {
        email,
        successful: false,
        createdAt: { gte: windowStart },
        ...(ipAddress ? { ipAddress } : {}),
      },
    }),
    ipAddress
      ? prisma.loginAttempt.count({
          where: {
            ipAddress,
            successful: false,
            createdAt: { gte: windowStart },
          },
        })
      : Promise.resolve(0),
  ]);
  return (
    byEmail > config.RATE_LIMIT_AUTH_MAX ||
    byIp > config.RATE_LIMIT_AUTH_MAX * IP_LIMIT_FACTOR
  );
}

/** Failed attempts allowed per address across all accounts, as a multiple of the per-account limit. */
const IP_LIMIT_FACTOR = 5;

/**
 * Counts one wrong password against an account and locks it at the threshold.
 * The row lock makes the count-and-lock decision one step, so parallel wrong
 * guesses can't each start from the same stale counter. Shared with the
 * password-change check, which is also a way to guess the current password.
 */
export async function recordWrongPassword(
  userId: string,
  threshold: number,
): Promise<{ justLocked: boolean; lockedUntil: Date | null }> {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId}::uuid FOR UPDATE`;
    const fresh = await tx.user.findUniqueOrThrow({
      where: { id: userId },
      select: { failedLoginCount: true, lockedUntil: true },
    });
    if (fresh.lockedUntil && fresh.lockedUntil > new Date()) {
      return { justLocked: false, lockedUntil: fresh.lockedUntil };
    }
    const failedLoginCount = fresh.failedLoginCount + 1;
    const justLocked = failedLoginCount >= threshold;
    const lockedUntil = justLocked
      ? new Date(Date.now() + config.LOCKOUT_DURATION_MINUTES * 60_000)
      : null;
    await tx.user.update({
      where: { id: userId },
      data: {
        failedLoginCount: justLocked ? 0 : failedLoginCount,
        lockedUntil,
      },
    });
    return { justLocked, lockedUntil };
  });
}

export interface LoginResult {
  user: User;
  method: "LOCAL" | "LDAP";
}

/**
 * What the audit log keeps of an identifier that matches no account. An
 * address-shaped one is kept as typed (that is what an investigator looks for);
 * anything else could be a password typed into the wrong box, so only a keyed
 * fingerprint of it is kept, enough to see the same guess repeated.
 */
function describeUnknownIdentifier(
  identifier: string,
): Record<string, unknown> {
  const clipped = identifier.slice(0, 254);
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clipped)) {
    return { attempted: clipped };
  }
  return {
    attemptedFingerprint: createHmac("sha256", config.SESSION_SECRET)
      .update(identifier)
      .digest("hex")
      .slice(0, 16),
    attemptedLength: identifier.length,
  };
}

/**
 * A failed sign-in answers no sooner than AUTH_MIN_FAILURE_MS, whichever
 * way it failed: an unknown account, a wrong local password and a wrong
 * directory password do different amounts of work (a directory bind is a
 * network round trip), and without the floor that difference tells them
 * apart. The refusal for too many attempts is cheap by design and is not padded.
 */
export async function login(input: LoginInput): Promise<LoginResult> {
  const started = Date.now();
  try {
    return await attemptLogin(input);
  } catch (error) {
    if (!(error instanceof RateLimitedError)) {
      await holdUntil(started, config.AUTH_MIN_FAILURE_MS);
    }
    throw error;
  }
}

async function attemptLogin(input: LoginInput): Promise<LoginResult> {
  const email = input.identifier.trim().toLowerCase();
  const context = { ipAddress: input.ipAddress, userAgent: input.userAgent };

  const attemptId = await beginAttempt({ email, ...context });
  if (await isRateLimited(email, input.ipAddress)) {
    // A refused request doesn't extend its own block.
    await prisma.loginAttempt.delete({ where: { id: attemptId } });
    throw new RateLimitedError();
  }

  // Repeated failures for this name: a correct, unused CAPTCHA answer comes first, before any password work.
  if (await captchaRequiredFor(email, attemptId)) {
    const ok = await consumeCaptcha(input.captcha?.id, input.captcha?.answer);
    if (!ok) {
      const invalid = Boolean(input.captcha?.id || input.captcha?.answer);
      await settleAttempt(attemptId, {
        successful: false,
        reason: invalid ? "CAPTCHA_INVALID" : "CAPTCHA_REQUIRED",
      });
      throw new CaptchaRequiredError(invalid);
    }
  }

  const user = await prisma.user.findFirst({
    where: { OR: [{ email }, { username: email }] },
  });

  if (!user) {
    await verifyPassword(await getDummyHash(), input.password);
    await settleAttempt(attemptId, {
      successful: false,
      reason: "UNKNOWN_EMAIL",
    });
    // Same writes as for a known account that is refused, so the two cost the same.
    await writeAudit({
      action: "AUTH_LOGIN_FAILED",
      entityType: "User",
      ipAddress: input.ipAddress,
      userAgent: input.userAgent,
      metadata: {
        reason: "UNKNOWN_ACCOUNT",
        ...describeUnknownIdentifier(input.identifier.trim()),
      },
    });
    throw new InvalidCredentialsError();
  }

  /** Every refusal that isn't a wrong password costs one dummy hash too, and its real reason lives only in the attempt row and the audit log. */
  const refuse = async (reason: string, error: Error): Promise<never> => {
    await verifyPassword(await getDummyHash(), input.password);
    await settleAttempt(attemptId, {
      userId: user.id,
      successful: false,
      reason,
    });
    await writeAudit({
      actorId: user.id,
      actorEmail: user.email,
      action: "AUTH_LOGIN_FAILED",
      entityType: "User",
      entityId: user.id,
      ipAddress: input.ipAddress,
      userAgent: input.userAgent,
      metadata: { reason },
    });
    throw error;
  };

  const isDirectory = user.source === "DIRECTORY";

  // A local-source account that signs in through a corporate identity (SAML
  // JIT) has no password here at all.
  if (!isDirectory && user.authProvider !== "LOCAL") {
    return refuse("PROVIDER_MISMATCH", new ProviderMismatchError());
  }

  const methods = await getAuthMethods();
  if (isDirectory ? !methods.ldap : !methods.local) {
    return refuse("METHOD_DISABLED", new AuthMethodDisabledError());
  }

  if (
    user.status === "DISABLED" ||
    user.status === "LOCKED" ||
    user.deletedAt ||
    (!isDirectory && !user.passwordHash)
  ) {
    return refuse("ACCOUNT_INACTIVE", new InvalidCredentialsError());
  }

  if (user.lockedUntil && user.lockedUntil > new Date()) {
    return refuse("LOCKED_OUT", new AccountLockedError(user.lockedUntil));
  }

  let passwordOk: boolean;
  if (isDirectory) {
    if (!user.username || !user.externalId) {
      passwordOk = false;
    } else {
      try {
        const outcome = await bindAsUser(
          await loadConnectionConfig(),
          user.username,
          user.externalId,
          input.password,
        );
        passwordOk = outcome.ok;
      } catch (error) {
        if (error instanceof DirectoryUnavailableError) {
          // Nothing is known about the password: not a failed attempt.
          await prisma.loginAttempt.delete({ where: { id: attemptId } });
          throw new LoginUnavailableError();
        }
        throw error;
      }
    }
  } else {
    passwordOk = await verifyPassword(
      user.passwordHash as string,
      input.password,
    );
  }

  if (!passwordOk) {
    const threshold = isDirectory
      ? config.LDAP_LOCKOUT_THRESHOLD
      : config.LOCKOUT_THRESHOLD;
    const outcome = await recordWrongPassword(user.id, threshold);

    await settleAttempt(attemptId, {
      userId: user.id,
      successful: false,
      reason: "BAD_PASSWORD",
    });
    await writeAudit({
      actorId: user.id,
      actorEmail: user.email,
      action: outcome.justLocked ? "AUTH_LOCKED_OUT" : "AUTH_LOGIN_FAILED",
      entityType: "User",
      entityId: user.id,
      ipAddress: input.ipAddress,
      userAgent: input.userAgent,
    });

    if (outcome.lockedUntil) {
      throw new AccountLockedError(outcome.lockedUntil);
    }
    throw new InvalidCredentialsError();
  }

  const updateData: {
    failedLoginCount: number;
    lockedUntil: null;
    lastLoginAt: Date;
    passwordHash?: string;
  } = {
    failedLoginCount: 0,
    lockedUntil: null,
    lastLoginAt: new Date(),
  };
  if (!isDirectory && user.passwordHash && needsRehash(user.passwordHash)) {
    updateData.passwordHash = await hashPassword(input.password);
  }

  // A lock committed while this request was verifying the password (a parallel
  // burst) must still win: re-check it under the row lock before issuing a session.
  const signedIn = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${user.id}::uuid FOR UPDATE`;
    const fresh = await tx.user.findUniqueOrThrow({
      where: { id: user.id },
      select: { lockedUntil: true },
    });
    if (fresh.lockedUntil && fresh.lockedUntil > new Date())
      return { locked: fresh.lockedUntil, user: null };
    return {
      locked: null,
      user: await tx.user.update({ where: { id: user.id }, data: updateData }),
    };
  });
  if (!signedIn.user)
    return refuse("LOCKED_OUT", new AccountLockedError(signedIn.locked));
  const updated = signedIn.user;

  await settleAttempt(attemptId, { userId: user.id, successful: true });
  await writeAudit({
    actorId: user.id,
    actorEmail: user.email,
    action: "AUTH_LOGIN_SUCCESS",
    entityType: "User",
    entityId: user.id,
    ipAddress: input.ipAddress,
    userAgent: input.userAgent,
  });

  return { user: updated, method: isDirectory ? "LDAP" : "LOCAL" };
}
