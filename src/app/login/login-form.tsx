"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ApiError, postJson } from "@/lib/api-client";

const formSchema = z.object({
  identifier: z.string().trim().min(1, "E-posta veya kullanıcı adınızı girin."),
  password: z.string().min(1, "Parolanızı girin."),
});

type FormValues = z.infer<typeof formSchema>;

export function LoginForm({
  passwordEnabled,
  samlEnabled,
}: {
  passwordEnabled: boolean;
  samlEnabled: boolean;
}) {
  const router = useRouter();
  const [formError, setFormError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({ resolver: zodResolver(formSchema) });

  async function onSubmit(values: FormValues) {
    setFormError(null);
    try {
      await postJson("/api/v1/auth/login", values);
      router.push("/dashboard");
      router.refresh();
    } catch (err) {
      if (err instanceof ApiError) {
        setFormError(err.message);
      } else {
        setFormError("Bir sorun oluştu. Lütfen tekrar deneyin.");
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
              <Label htmlFor="identifier">E-posta veya kullanıcı adı</Label>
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
              <Label htmlFor="password">Parola</Label>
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

            {formError && (
              <p role="alert" className="text-destructive text-sm">
                {formError}
              </p>
            )}

            <Button type="submit" className="w-full" disabled={isSubmitting}>
              {isSubmitting ? "Giriş yapılıyor…" : "Giriş yap"}
            </Button>
          </form>

          <div className="text-center">
            <a
              href="/forgot-password"
              className="text-muted-foreground text-sm hover:underline"
            >
              Parolamı unuttum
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
                  veya
                </span>
              </div>
            </div>
          )}
          <Button variant="outline" className="w-full" asChild>
            <a href="/api/v1/auth/saml/login">Kurum hesabınızla giriş yapın</a>
          </Button>
        </>
      )}
    </div>
  );
}
