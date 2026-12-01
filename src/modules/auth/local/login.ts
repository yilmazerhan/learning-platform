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
import { prisma } from "@/server/db";
import { config } from "@/server/config";
import { writeAudit } from "@/modules/audit";
import type { User } from "@/generated/prisma/client";
import {
  bindAsUser,
  DirectoryUnavailableError,
  loadConnectionConfig,
} from "@/modules/directory";
import { getAuthMethods } from "@/modules/auth/methods";
import { hashPassword, needsRehash, verifyPassword } from "./password";
import {
  AccountLockedError,
  AuthMethodDisabledError,
  LoginUnavailableError,
  InvalidCredentialsError,
  ProviderMismatchError,
  RateLimitedError,
} from "./errors";

export interface LoginInput {
  /** E-mail address or directory username. */
  identifier: string;
  password: string;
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

async function recordAttempt(input: {
  email: string;
  userId?: string | null;
  successful: boolean;
  reason?: string;
  ipAddress?: string | null;
  userAgent?: string | null;
}) {
  await prisma.loginAttempt.create({
    data: {
      email: input.email,
      userId: input.userId ?? undefined,
      successful: input.successful,
      reason: input.reason,
      ipAddress: input.ipAddress ?? undefined,
      userAgent: input.userAgent ? input.userAgent.slice(0, 512) : undefined,
    },
  });
}

async function isRateLimited(
  email: string,
  ipAddress?: string | null,
): Promise<boolean> {
  const windowStart = new Date(
    Date.now() - config.RATE_LIMIT_AUTH_WINDOW_MINUTES * 60_000,
  );
  const [byEmail, byIp] = await Promise.all([
    prisma.loginAttempt.count({
      where: { email, createdAt: { gte: windowStart } },
    }),
    ipAddress
      ? prisma.loginAttempt.count({
          where: { ipAddress, createdAt: { gte: windowStart } },
        })
      : Promise.resolve(0),
  ]);
  return (
    byEmail >= config.RATE_LIMIT_AUTH_MAX || byIp >= config.RATE_LIMIT_AUTH_MAX
  );
}

export interface LoginResult {
  user: User;
  method: "LOCAL" | "LDAP";
}

export async function login(input: LoginInput): Promise<LoginResult> {
  const email = input.identifier.trim().toLowerCase();

  if (await isRateLimited(email, input.ipAddress)) {
    throw new RateLimitedError();
  }

  const user = await prisma.user.findFirst({
    where: { OR: [{ email }, { username: email }] },
  });

  if (!user) {
    await verifyPassword(await getDummyHash(), input.password);
    await recordAttempt({
      email,
      successful: false,
      reason: "UNKNOWN_EMAIL",
      ipAddress: input.ipAddress,
      userAgent: input.userAgent,
    });
    throw new InvalidCredentialsError();
  }

  const isDirectory = user.source === "DIRECTORY";

  // A local-source account that signs in through a corporate identity (SAML
  // JIT) has no password here at all.
  if (!isDirectory && user.authProvider !== "LOCAL") {
    await recordAttempt({
      email,
      userId: user.id,
      successful: false,
      reason: "PROVIDER_MISMATCH",
      ipAddress: input.ipAddress,
      userAgent: input.userAgent,
    });
    throw new ProviderMismatchError();
  }

  const methods = await getAuthMethods();
  if (isDirectory ? !methods.ldap : !methods.local) {
    await recordAttempt({
      email,
      userId: user.id,
      successful: false,
      reason: "METHOD_DISABLED",
      ipAddress: input.ipAddress,
      userAgent: input.userAgent,
    });
    throw new AuthMethodDisabledError();
  }

  if (
    user.status === "DISABLED" ||
    user.status === "LOCKED" ||
    user.deletedAt ||
    (!isDirectory && !user.passwordHash)
  ) {
    await recordAttempt({
      email,
      userId: user.id,
      successful: false,
      reason: "ACCOUNT_INACTIVE",
      ipAddress: input.ipAddress,
      userAgent: input.userAgent,
    });
    throw new InvalidCredentialsError();
  }

  if (user.lockedUntil && user.lockedUntil > new Date()) {
    await recordAttempt({
      email,
      userId: user.id,
      successful: false,
      reason: "LOCKED_OUT",
      ipAddress: input.ipAddress,
      userAgent: input.userAgent,
    });
    throw new AccountLockedError(user.lockedUntil);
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
    const failedLoginCount = user.failedLoginCount + 1;
    const threshold = isDirectory
      ? config.LDAP_LOCKOUT_THRESHOLD
      : config.LOCKOUT_THRESHOLD;
    const justLocked = failedLoginCount >= threshold;
    const lockedUntil = justLocked
      ? new Date(Date.now() + config.LOCKOUT_DURATION_MINUTES * 60_000)
      : null;

    await prisma.user.update({
      where: { id: user.id },
      data: {
        failedLoginCount: justLocked ? 0 : failedLoginCount,
        lockedUntil,
      },
    });
    await recordAttempt({
      email,
      userId: user.id,
      successful: false,
      reason: "BAD_PASSWORD",
      ipAddress: input.ipAddress,
      userAgent: input.userAgent,
    });
    await writeAudit({
      actorId: user.id,
      actorEmail: user.email,
      action: justLocked ? "AUTH_LOCKED_OUT" : "AUTH_LOGIN_FAILED",
      entityType: "User",
      entityId: user.id,
      ipAddress: input.ipAddress,
      userAgent: input.userAgent,
    });

    if (justLocked && lockedUntil) {
      throw new AccountLockedError(lockedUntil);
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

  const updated = await prisma.user.update({
    where: { id: user.id },
    data: updateData,
  });

  await recordAttempt({
    email,
    userId: user.id,
    successful: true,
    ipAddress: input.ipAddress,
    userAgent: input.userAgent,
  });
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
