"use client";

import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { useRouter, useSearchParams } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ApiError, postJson } from "@/lib/api-client";

function makeFormSchema(t: (key: "newPasswordRequired") => string) {
  return z.object({
    newPassword: z.string().min(1, t("newPasswordRequired")),
  });
}

type FormValues = z.infer<ReturnType<typeof makeFormSchema>>;

export function ResetPasswordForm() {
  const t = useTranslations("auth.reset");
  const router = useRouter();
  const formSchema = useMemo(() => makeFormSchema(t), [t]);
  const token = useSearchParams().get("token");
  const [formError, setFormError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({ resolver: zodResolver(formSchema) });

  async function onSubmit(values: FormValues) {
    if (!token) {
      setFormError(t("missingToken"));
      return;
    }
    setFormError(null);
    try {
      await postJson("/api/v1/auth/password/reset", {
        token,
        newPassword: values.newPassword,
      });
      setDone(true);
      setTimeout(() => router.push("/login"), 2000);
    } catch (err) {
      if (err instanceof ApiError) {
        const detail = err.details?.map((d) => d.message).join(" ");
        setFormError(detail || err.message);
      } else {
        setFormError(t("error"));
      }
    }
  }

  if (!token) {
    return (
      <p role="alert" className="text-destructive text-center text-sm">
        {t("invalidLink")}
      </p>
    );
  }

  if (done) {
    return (
      <p role="status" className="text-center text-sm">
        {t("done")}
      </p>
    );
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
      <div className="space-y-2">
        <Label htmlFor="newPassword">{t("newPassword")}</Label>
        <Input
          id="newPassword"
          type="password"
          autoComplete="new-password"
          aria-invalid={!!errors.newPassword}
          {...register("newPassword")}
        />
        {errors.newPassword && (
          <p className="text-destructive text-sm">
            {errors.newPassword.message}
          </p>
        )}
      </div>

      {formError && (
        <p role="alert" className="text-destructive text-sm">
          {formError}
        </p>
      )}

      <Button type="submit" className="w-full" disabled={isSubmitting}>
        {isSubmitting ? t("submitting") : t("submit")}
      </Button>
    </form>
  );
}
