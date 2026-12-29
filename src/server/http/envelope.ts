/** Consistent success/error response shapes — API.md §1. */
import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { localizeServerMessage } from "@/i18n/server-localize";
import { getRequestLocale } from "./locale";

export interface ApiErrorDetail {
  field: string;
  message: string;
}

export type ApiErrorCode =
  | "UNAUTHENTICATED"
  | "SESSION_EXPIRED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "VALIDATION_FAILED"
  | "INVALID_TRANSITION"
  | "STALE_RESOURCE"
  | "ALREADY_DECIDED"
  | "ASSIGNMENT_NOT_YOURS"
  | "COMMENT_REQUIRED"
  | "FILE_TYPE_REJECTED"
  | "FILE_TOO_LARGE"
  | "UPLOAD_FAILED"
  | "RATE_LIMITED"
  | "CSRF_FAILED"
  | "ACCOUNT_LOCKED"
  | "PROVIDER_MISMATCH"
  | "AUTH_METHOD_DISABLED"
  | "LOGIN_UNAVAILABLE"
  | "CAPTCHA_REQUIRED"
  | "DIRECTORY_BUSY"
  | "SYNC_SAFETY_STOP"
  | "LAST_AUTH_METHOD"
  | "CONSENT_REQUIRED"
  | "PASSWORD_CHANGE_REQUIRED"
  | "INTERNAL_ERROR";

export function jsonSuccess<T>(
  data: T,
  init?: {
    status?: number;
    meta?: Record<string, unknown>;
    headers?: HeadersInit;
  },
): NextResponse {
  return NextResponse.json(
    { data, ...(init?.meta ? { meta: init.meta } : {}) },
    { status: init?.status ?? 200, headers: init?.headers },
  );
}

/** Builds the error envelope; `message` and `details[].message` follow the request's interface language. */
export async function jsonError(
  status: number,
  code: ApiErrorCode,
  message: string,
  details?: ApiErrorDetail[],
  traceId: string = randomUUID(),
): Promise<NextResponse> {
  const locale = await getRequestLocale();
  const localized = details?.map((d) => ({
    field: d.field,
    message: localizeServerMessage(d.message, locale),
  }));
  return NextResponse.json(
    {
      error: {
        code,
        message: localizeServerMessage(message, locale),
        ...(localized && localized.length > 0 ? { details: localized } : {}),
        traceId,
      },
    },
    { status },
  );
}
