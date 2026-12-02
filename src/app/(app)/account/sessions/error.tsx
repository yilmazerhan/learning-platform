"use client";

import { useTranslations } from "next-intl";
import { ErrorState } from "@/components/app/error-state";

/** Next.js route-level error boundary — UI_UX_SPEC.md §7's Error state. */
export default function SessionsError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const t = useTranslations("account.sessions");
  return (
    <ErrorState
      message={t("loadError")}
      traceId={error.digest}
      onRetry={reset}
    />
  );
}
