import { NextRequest } from "next/server";
import { config } from "@/server/config";
import { jsonSuccess } from "@/server/http/envelope";
import {
  checkDbRateLimit,
  rateLimitedResponse,
} from "@/server/http/rate-limit";
import { getClientIp } from "@/server/http/request-context";
import { createCaptcha } from "@/modules/auth/captcha";

/** A new sign-in challenge. Public (it is asked for before anyone is signed in), so it is limited per address. */
export async function GET(request: NextRequest) {
  const ipAddress = getClientIp(request);
  if (ipAddress) {
    const limit = await checkDbRateLimit(
      "login-captcha-ip",
      ipAddress,
      config.RATE_LIMIT_AUTH_MAX * 5,
      config.RATE_LIMIT_AUTH_WINDOW_MINUTES * 60_000,
    );
    if (!limit.allowed) return rateLimitedResponse(limit.retryAfterSeconds);
  }
  const response = jsonSuccess(await createCaptcha());
  response.headers.set("Cache-Control", "no-store");
  return response;
}
