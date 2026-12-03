import { NextRequest } from "next/server";
import { z } from "zod";
import { config } from "@/server/config";
import { after } from "next/server";
import { jsonError, jsonSuccess } from "@/server/http/envelope";
import { verifyCsrf } from "@/server/http/csrf";
import {
  checkDbRateLimit,
  rateLimitedResponse,
} from "@/server/http/rate-limit";
import { holdUntil } from "@/server/http/min-duration";
import { getClientIp } from "@/server/http/request-context";
import { localizeForRequest } from "@/server/http/locale";
import { requestPasswordReset } from "@/modules/auth/local";

/** Reset mails per address in one rate-limit window. */
const PASSWORD_FORGOT_PER_EMAIL_MAX = 3;

const bodySchema = z.object({ email: z.string().email() });

/** Always the same response, regardless of whether the email exists — AUTHENTICATION.md §2. */
const NEUTRAL_MESSAGE =
  "If an account exists for that email, a reset link has been sent.";

export async function POST(request: NextRequest) {
  const started = Date.now();
  if (!verifyCsrf(request, { requireToken: false })) {
    return jsonError(403, "CSRF_FAILED", "Request could not be verified.");
  }

  const ipAddress = getClientIp(request);
  const windowMs = config.RATE_LIMIT_AUTH_WINDOW_MINUTES * 60_000;
  // Without a known client address there is no honest per-address bucket (one shared bucket would let anyone block everyone).
  if (ipAddress) {
    const byIp = await checkDbRateLimit(
      "password-forgot-ip",
      ipAddress,
      config.RATE_LIMIT_AUTH_MAX,
      windowMs,
    );
    if (!byIp.allowed) return rateLimitedResponse(byIp.retryAfterSeconds);
  }

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return jsonError(
      422,
      "VALIDATION_FAILED",
      "Enter a valid email address.",
      parsed.error.issues.map((issue) => ({
        field: issue.path.join("."),
        message: issue.message,
      })),
    );
  }

  // Per mailbox, silently: the answer stays the same, but nobody can fill someone's inbox with reset mails.
  const byEmail = await checkDbRateLimit(
    "password-forgot-email",
    parsed.data.email.trim().toLowerCase(),
    PASSWORD_FORGOT_PER_EMAIL_MAX,
    windowMs,
  );
  if (byEmail.allowed) {
    // Do the extra work for an existing account after the answer has gone out,
    // so response time does not tell which addresses have an account.
    const work = () =>
      requestPasswordReset(parsed.data.email, ipAddress).catch(() => {});
    try {
      after(work);
    } catch {
      await work(); // outside a request scope (tests, scripts)
    }
  }

  // Whatever happened above, the answer takes the same minimum time.
  await holdUntil(started, config.AUTH_MIN_FAILURE_MS);
  return jsonSuccess({ message: await localizeForRequest(NEUTRAL_MESSAGE) });
}
