"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { ApiError, CSRF_COOKIE_NAME, postJson } from "@/lib/api-client";

export function EnrollButton({ courseId }: { courseId: string }) {
  const router = useRouter();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);

  async function enroll() {
    setBusy(true);
    try {
      await postJson(
        `/api/v1/courses/${courseId}/enroll`,
        {},
        { csrfCookieName: CSRF_COOKIE_NAME },
      );
      toast({ title: "Kursa kaydoldunuz." });
      router.refresh();
    } catch (err) {
      toast({
        title: err instanceof ApiError ? err.message : "Kayıt yapılamadı.",
        variant: "destructive",
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Button disabled={busy} onClick={() => void enroll()}>
      Kursa kaydol
    </Button>
  );
}
