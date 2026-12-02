"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { ApiError, CSRF_COOKIE_NAME, postJson } from "@/lib/api-client";

export function ConsentForm({ version }: { version: number }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function accept() {
    setBusy(true);
    try {
      await postJson(
        "/api/v1/me/consent",
        { version },
        { csrfCookieName: CSRF_COOKIE_NAME },
      );
      router.push("/dashboard");
      router.refresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Kaydedilemedi.");
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2">
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
      <Button disabled={busy} onClick={() => void accept()}>
        Okudum, anladım
      </Button>
    </div>
  );
}
