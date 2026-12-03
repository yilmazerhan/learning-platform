import { NextRequest } from "next/server";
import { config } from "@/server/config";
import { jsonError } from "@/server/http/envelope";
import { generateSpMetadata } from "@/modules/auth/saml";
import {
  checkDbRateLimit,
  rateLimitedResponse,
  SAML_LIMIT_FACTOR,
} from "@/server/http/rate-limit";
import { getClientIp } from "@/server/http/request-context";

/** Open like login/acs; cheap to generate, but still bounded for consistency. */
export async function GET(request: NextRequest) {
  if (!config.AUTH_SAML_ENABLED) {
    return jsonError(404, "NOT_FOUND", "SAML sign-in is not enabled.");
  }

  const ipAddress = getClientIp(request);
  if (ipAddress) {
    const limit = await checkDbRateLimit(
      "saml-metadata-ip",
      ipAddress,
      config.RATE_LIMIT_AUTH_MAX * SAML_LIMIT_FACTOR,
      config.RATE_LIMIT_AUTH_WINDOW_MINUTES * 60_000,
    );
    if (!limit.allowed) return rateLimitedResponse(limit.retryAfterSeconds);
  }

  const xml = generateSpMetadata();
  return new Response(xml, {
    headers: { "Content-Type": "application/samlmetadata+xml" },
  });
}
