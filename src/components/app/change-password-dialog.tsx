"use client";

import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { ApiError, CSRF_COOKIE_NAME, postJson } from "@/lib/api-client";

function makeFormSchema(
  t: (
    key: "currentRequired" | "newRequired" | "confirmRequired" | "mismatch",
  ) => string,
) {
  return z
    .object({
      currentPassword: z.string().min(1, t("currentRequired")),
      newPassword: z.string().min(1, t("newRequired")),
      confirmPassword: z.string().min(1, t("confirmRequired")),
    })
    .refine((data) => data.newPassword === data.confirmPassword, {
      message: t("mismatch"),
      path: ["confirmPassword"],
    });
}

type FormValues = z.infer<ReturnType<typeof makeFormSchema>>;

export function ChangePasswordDialog({
  open,
  onOpenChange,
  forced = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** An administrator-set password must be replaced before anything else: no cancel, no dismiss. */
  forced?: boolean;
}) {
  const t = useTranslations("shell.changePassword");
  const tc = useTranslations("common");
  const formSchema = useMemo(() => makeFormSchema(t), [t]);
  const { toast } = useToast();
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({ resolver: zodResolver(formSchema) });

  async function onSubmit(values: FormValues) {
    setFormError(null);
    try {
      await postJson(
        "/api/v1/auth/password/change",
        {
          currentPassword: values.currentPassword,
          newPassword: values.newPassword,
        },
        { csrfCookieName: CSRF_COOKIE_NAME },
      );
      toast({ title: t("changed") });
      reset();
      onOpenChange(false);
      if (forced) window.location.reload();
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.details?.length) {
          for (const detail of err.details) {
            setError("newPassword", { message: detail.message });
          }
        } else {
          setFormError(err.message);
        }
      } else {
        setFormError(t("error"));
      }
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (forced && !next) return;
        if (!next) reset();
        onOpenChange(next);
      }}
    >
      <DialogContent
        onEscapeKeyDown={forced ? (e) => e.preventDefault() : undefined}
        onInteractOutside={forced ? (e) => e.preventDefault() : undefined}
      >
        <form onSubmit={handleSubmit(onSubmit)} noValidate>
          <DialogHeader>
            <DialogTitle>{t("title")}</DialogTitle>
            <DialogDescription>
              {forced ? t("forcedDescription") : t("description")}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <Label htmlFor="currentPassword">{t("current")}</Label>
              <Input
                id="currentPassword"
                type="password"
                autoComplete="current-password"
                aria-invalid={!!errors.currentPassword}
                {...register("currentPassword")}
              />
              {errors.currentPassword && (
                <p className="text-destructive text-sm">
                  {errors.currentPassword.message}
                </p>
              )}
            </div>
            <div className="space-y-2">
              <Label htmlFor="newPassword">{t("new")}</Label>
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
            <div className="space-y-2">
              <Label htmlFor="confirmPassword">{t("confirm")}</Label>
              <Input
                id="confirmPassword"
                type="password"
                autoComplete="new-password"
                aria-invalid={!!errors.confirmPassword}
                {...register("confirmPassword")}
              />
              {errors.confirmPassword && (
                <p className="text-destructive text-sm">
                  {errors.confirmPassword.message}
                </p>
              )}
            </div>
            {formError && (
              <p role="alert" className="text-destructive text-sm">
                {formError}
              </p>
            )}
          </div>

          <DialogFooter>
            {!forced && (
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
                disabled={isSubmitting}
              >
                {tc("cancel")}
              </Button>
            )}
            <Button type="submit" disabled={isSubmitting}>
              {isSubmitting ? t("submitting") : t("submit")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
