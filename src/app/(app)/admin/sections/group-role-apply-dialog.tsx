"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { useToast } from "@/hooks/use-toast";
import {
  ApiError,
  CSRF_COOKIE_NAME,
  getJson,
  postJson,
} from "@/lib/api-client";
import { useRoleLabels } from "../role-labels";

type Mode = "REPLACE" | "MISSING_ONLY";

interface Preview {
  roleKeys: string[];
  members: number;
  withRoles: number;
  withoutRoles: number;
  protectedMembers: number;
}

interface Result {
  changed: number;
  unchanged: number;
  protectedMembers: number;
}

/**
 * Asked right after roles were granted to a group: copy them onto the members
 * as roles of their own? "Yes" replaces every member's own roles (administrators
 * and the person asking are protected); "No" only fills members who have none.
 */
export function GroupRoleApplyDialog({
  group,
  onClose,
}: {
  group: { id: string; name: string } | null;
  onClose: () => void;
}) {
  const t = useTranslations("adminGroups");
  const tc = useTranslations("common");
  const roleLabels = useRoleLabels();
  const { toast } = useToast();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [mode, setMode] = useState<Mode>("MISSING_ONLY");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setPreview(null);
    setMode("MISSING_ONLY");
    if (!group) return;
    getJson<Preview>(`/api/v1/groups/${group.id}/roles/apply`)
      .then(setPreview)
      .catch(() => {
        toast({ title: t("apply.loadFailed"), variant: "destructive" });
        onClose();
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload only for another group.
  }, [group?.id]);

  async function apply() {
    if (!group) return;
    setBusy(true);
    try {
      const result = await postJson<Result>(
        `/api/v1/groups/${group.id}/roles/apply`,
        { mode },
        { csrfCookieName: CSRF_COOKIE_NAME },
      );
      toast({
        title: t("apply.result", {
          changed: result.changed,
          unchanged: result.unchanged,
          protectedCount: result.protectedMembers,
        }),
      });
      onClose();
    } catch (err) {
      toast({
        title: err instanceof ApiError ? err.message : t("apply.failed"),
        variant: "destructive",
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={group !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        {group && (
          <>
            <DialogHeader>
              <DialogTitle>{t("apply.title")}</DialogTitle>
              <DialogDescription>
                {preview
                  ? t("apply.description", {
                      name: group.name,
                      roles: preview.roleKeys
                        .map((k) => roleLabels.role(k, k))
                        .join(", "),
                    })
                  : tc("loading")}
              </DialogDescription>
            </DialogHeader>
            {preview &&
              (preview.members === 0 ? (
                <p className="text-sm">{t("apply.noMembers")}</p>
              ) : (
                <div className="space-y-4">
                  <p className="text-sm">
                    {t("apply.summary", {
                      members: preview.members,
                      withRoles: preview.withRoles,
                      withoutRoles: preview.withoutRoles,
                    })}
                  </p>
                  <RadioGroup
                    value={mode}
                    onValueChange={(v) =>
                      setMode(v === "REPLACE" ? "REPLACE" : "MISSING_ONLY")
                    }
                    className="space-y-3"
                  >
                    <div className="flex items-start gap-3">
                      <RadioGroupItem value="REPLACE" id="apply-replace" />
                      <div className="space-y-0.5">
                        <Label htmlFor="apply-replace">
                          {t("apply.replaceLabel")}
                        </Label>
                        <p className="text-muted-foreground text-xs">
                          {t("apply.replaceHint")}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-start gap-3">
                      <RadioGroupItem value="MISSING_ONLY" id="apply-missing" />
                      <div className="space-y-0.5">
                        <Label htmlFor="apply-missing">
                          {t("apply.missingLabel")}
                        </Label>
                        <p className="text-muted-foreground text-xs">
                          {t("apply.missingHint")}
                        </p>
                      </div>
                    </div>
                  </RadioGroup>
                  {mode === "REPLACE" && preview.protectedMembers > 0 && (
                    <p className="text-muted-foreground text-xs">
                      {t("apply.protectedNote", {
                        count: preview.protectedMembers,
                      })}
                    </p>
                  )}
                </div>
              ))}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose}>
                {t("apply.skip")}
              </Button>
              <Button
                type="button"
                disabled={busy || !preview || preview.members === 0}
                onClick={() => void apply()}
              >
                {t("apply.submit")}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
