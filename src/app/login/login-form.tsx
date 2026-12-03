"use client";

import { useCallback, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ApiError, getJson, postJson } from "@/lib/api-client";

function makeFormSchema(
  t: (key: "identifierRequired" | "passwordRequired") => string,
) {
  return z.object({
    identifier: z.string().trim().min(1, t("identifierRequired")),
    password: z.string().min(1, t("passwordRequired")),
    captchaAnswer: z.string().trim().optional(),
  });
}

type FormValues = z.infer<ReturnType<typeof makeFormSchema>>;

export function LoginForm({
  passwordEnabled,
  samlEnabled,
}: {
  passwordEnabled: boolean;
  samlEnabled: boolean;
}) {
  const t = useTranslations("auth.login");
  const router = useRouter();
  const formSchema = useMemo(() => makeFormSchema(t), [t]);
  const [formError, setFormError] = useState<string | null>(null);
  // Shown once the server asks for it, after repeated failed sign-ins.
  const [captcha, setCaptcha] = useState<{ id: string; image: string } | null>(
    null,
  );
  const [captchaWanted, setCaptchaWanted] = useState(false);

  const loadCaptcha = useCallback(async () => {
    try {
      setCaptcha(
        await getJson<{ id: string; image: string }>("/api/v1/auth/captcha"),
      );
    } catch {
      setCaptcha(null);
    }
  }, []);

  const {
    register,
    handleSubmit,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({ resolver: zodResolver(formSchema) });

  async function onSubmit(values: FormValues) {
    setFormError(null);
    if (captchaWanted && !values.captchaAnswer) {
      setFormError(t("captchaRequired"));
      return;
    }
    try {
      await postJson("/api/v1/auth/login", {
        identifier: values.identifier,
        password: values.password,
        ...(captchaWanted && captcha && values.captchaAnswer
          ? { captchaId: captcha.id, captchaAnswer: values.captchaAnswer }
          : {}),
      });
      router.push("/dashboard");
      router.refresh();
    } catch (err) {
      if (err instanceof ApiError) {
        setFormError(err.message);
        // A challenge is single use, so every refusal while it is on screen needs a fresh one.
        const wantsCaptcha =
          err.code === "CAPTCHA_REQUIRED" ||
          err.details?.some((d) => d.field === "captcha") === true;
        if (wantsCaptcha || captchaWanted) {
          setCaptchaWanted(true);
          setValue("captchaAnswer", "");
          await loadCaptcha();
        }
      } else {
        setFormError(t("error"));
      }
    }
  }

  return (
    <div className="space-y-4">
      {passwordEnabled && (
        <>
          <form
            onSubmit={handleSubmit(onSubmit)}
            className="space-y-4"
            noValidate
          >
            <div className="space-y-2">
              <Label htmlFor="identifier">{t("identifier")}</Label>
              <Input
                id="identifier"
                type="text"
                autoComplete="username"
                aria-invalid={!!errors.identifier}
                {...register("identifier")}
              />
              {errors.identifier && (
                <p className="text-destructive text-sm">
                  {errors.identifier.message}
                </p>
              )}
            </div>
            <div className="space-y-2">
              <Label htmlFor="password">{t("password")}</Label>
              <Input
                id="password"
                type="password"
                autoComplete="current-password"
                aria-invalid={!!errors.password}
                {...register("password")}
              />
              {errors.password && (
                <p className="text-destructive text-sm">
                  {errors.password.message}
                </p>
              )}
            </div>

            {captchaWanted && (
              <div className="space-y-2">
                <Label htmlFor="captchaAnswer">{t("captchaLabel")}</Label>
                {captcha && (
                  <div className="flex items-center gap-2">
                    {/* eslint-disable-next-line @next/next/no-img-element -- a generated data: URL */}
                    <img
                      src={captcha.image}
                      alt={t("captchaImageAlt")}
                      width={220}
                      height={70}
                      className="border-border rounded-md border"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => void loadCaptcha()}
                    >
                      {t("captchaRefresh")}
                    </Button>
                  </div>
                )}
                <Input
                  id="captchaAnswer"
                  type="text"
                  autoComplete="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                  maxLength={16}
                  aria-describedby="captchaHint"
                  {...register("captchaAnswer")}
                />
                <p id="captchaHint" className="text-muted-foreground text-xs">
                  {t("captchaHint")}
                </p>
              </div>
            )}

            {formError && (
              <p role="alert" className="text-destructive text-sm">
                {formError}
              </p>
            )}

            <Button type="submit" className="w-full" disabled={isSubmitting}>
              {isSubmitting ? t("submitting") : t("submit")}
            </Button>
          </form>

          <div className="text-center">
            <a
              href="/forgot-password"
              className="text-muted-foreground text-sm hover:underline"
            >
              {t("forgot")}
            </a>
          </div>
        </>
      )}

      {samlEnabled && (
        <>
          {passwordEnabled && (
            <div className="relative">
              <div className="border-border absolute inset-0 flex items-center">
                <span className="w-full border-t" />
              </div>
              <div className="relative flex justify-center text-xs uppercase">
                <span className="bg-background text-muted-foreground px-2">
                  {t("or")}
                </span>
              </div>
            </div>
          )}
          <Button variant="outline" className="w-full" asChild>
            <a href="/api/v1/auth/saml/login">{t("saml")}</a>
          </Button>
        </>
      )}
    </div>
  );
}
