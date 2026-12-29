"use client";

import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { postJson } from "@/lib/api-client";

function makeFormSchema(t: (key: "emailInvalid") => string) {
  return z.object({
    email: z.string().email(t("emailInvalid")),
  });
}

type FormValues = z.infer<ReturnType<typeof makeFormSchema>>;

export function ForgotPasswordForm() {
  const t = useTranslations("auth.forgot");
  const formSchema = useMemo(() => makeFormSchema(t), [t]);
  const [sent, setSent] = useState(false);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({ resolver: zodResolver(formSchema) });

  async function onSubmit(values: FormValues) {
    // Always shows the same confirmation — the endpoint never reveals
    // whether the email exists (AUTHENTICATION.md §2).
    await postJson("/api/v1/auth/password/forgot", values).catch(
      () => undefined,
    );
    setSent(true);
  }

  if (sent) {
    return (
      <p role="status" className="text-center text-sm">
        {t("sent")}
      </p>
    );
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
      <div className="space-y-2">
        <Label htmlFor="email">{t("email")}</Label>
        <Input
          id="email"
          type="email"
          autoComplete="username"
          aria-invalid={!!errors.email}
          {...register("email")}
        />
        {errors.email && (
          <p className="text-destructive text-sm">{errors.email.message}</p>
        )}
      </div>
      <Button type="submit" className="w-full" disabled={isSubmitting}>
        {isSubmitting ? t("submitting") : t("submit")}
      </Button>
      <div className="text-center">
        <a
          href="/login"
          className="text-muted-foreground text-sm hover:underline"
        >
          {t("back")}
        </a>
      </div>
    </form>
  );
}
