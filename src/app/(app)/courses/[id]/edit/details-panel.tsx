"use client";

import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import {
  ApiError,
  CSRF_COOKIE_NAME,
  deleteJson,
  getJson,
  patchJson,
  postJson,
} from "@/lib/api-client";
import { UserPicker } from "../../../admin/user-picker";
import type { CourseDetailDto } from "@/modules/catalog";

interface Options {
  categories: { id: string; name: string }[];
  departments: { id: string; name: string }[];
  groups: { id: string; name: string }[];
}

const LEVELS = ["BEGINNER", "INTERMEDIATE", "ADVANCED"] as const;

type RuleKey = `${"DEPARTMENT" | "GROUP"}:${string}`;

/** Everything about the course that is not its outline: text, level, pass mark, visibility, instructors. */
export function DetailsPanel({
  course,
  currentUserId,
  onChange,
}: {
  course: CourseDetailDto;
  currentUserId: string;
  onChange: (course: CourseDetailDto) => void;
}) {
  const t = useTranslations("editor");
  const tc = useTranslations("common");
  const { toast } = useToast();
  const v = course.version;
  const disabled = !course.editable;

  const [options, setOptions] = useState<Options | null>(null);
  const [title, setTitle] = useState(v.title);
  const [description, setDescription] = useState(v.description);
  const [outcomes, setOutcomes] = useState(v.outcomes.join("\n"));
  const [level, setLevel] = useState<string>(v.level);
  const [passRate, setPassRate] = useState(String(v.passRate));
  const [restricted, setRestricted] = useState(v.restricted);
  const [rules, setRules] = useState<Set<RuleKey>>(
    new Set(v.rules.map((r) => `${r.kind}:${r.targetId}` as RuleKey)),
  );
  const [categoryId, setCategoryId] = useState(course.categoryId ?? "none");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    getJson<Options>("/api/v1/course-options")
      .then(setOptions)
      .catch(() => setOptions({ categories: [], departments: [], groups: [] }));
  }, []);

  function toggleRule(key: RuleKey, on: boolean) {
    setRules((prev) => {
      const next = new Set(prev);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });
  }

  async function save() {
    const rate = Number(passRate);
    if (!Number.isInteger(rate) || rate < 1 || rate > 100) {
      toast({
        title: t("passRateInvalid"),
        variant: "destructive",
      });
      return;
    }
    setSaving(true);
    try {
      let next = await patchJson<CourseDetailDto>(
        `/api/v1/courses/${course.id}/version`,
        {
          title,
          description,
          outcomes: outcomes
            .split("\n")
            .map((l) => l.trim())
            .filter(Boolean),
          level,
          passRate: rate,
          restricted,
          rules: [...rules].map((k) => {
            const [kind, targetId] = k.split(":");
            return { kind, targetId };
          }),
        },
        { csrfCookieName: CSRF_COOKIE_NAME },
      );
      const wanted = categoryId === "none" ? null : categoryId;
      if (wanted !== course.categoryId) {
        next = await patchJson<CourseDetailDto>(
          `/api/v1/courses/${course.id}`,
          { categoryId: wanted },
          { csrfCookieName: CSRF_COOKIE_NAME },
        );
      }
      onChange(next);
      toast({ title: t("detailsSaved") });
    } catch (err) {
      const detail =
        err instanceof ApiError && err.details?.[0]
          ? err.details[0].message
          : err instanceof ApiError
            ? err.message
            : t("saveFailed");
      toast({ title: detail, variant: "destructive" });
    } finally {
      setSaving(false);
    }
  }

  async function addInstructor(userId: string) {
    try {
      onChange(
        await postJson<CourseDetailDto>(
          `/api/v1/courses/${course.id}/instructors`,
          { userId },
          { csrfCookieName: CSRF_COOKIE_NAME },
        ),
      );
    } catch (err) {
      toast({
        title: err instanceof ApiError ? err.message : t("addFailed"),
        variant: "destructive",
      });
    }
  }

  async function removeInstructor(userId: string) {
    try {
      onChange(
        await deleteJson<CourseDetailDto>(
          `/api/v1/courses/${course.id}/instructors/${userId}`,
          { csrfCookieName: CSRF_COOKIE_NAME },
        ),
      );
    } catch (err) {
      toast({
        title: err instanceof ApiError ? err.message : t("removeFailed"),
        variant: "destructive",
      });
    }
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t("detailsTitle")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="course-title">{t("titleLabel")}</Label>
            <Input
              id="course-title"
              value={title}
              maxLength={200}
              disabled={disabled}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="course-category">{t("categoryLabel")}</Label>
            <Select
              value={categoryId}
              disabled={disabled}
              onValueChange={setCategoryId}
            >
              <SelectTrigger id="course-category">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">{t("noCategory")}</SelectItem>
                {options?.categories.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="course-description">{t("descriptionLabel")}</Label>
            <Textarea
              id="course-description"
              rows={5}
              value={description}
              disabled={disabled}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="course-outcomes">{t("outcomesLabel")}</Label>
            <Textarea
              id="course-outcomes"
              rows={4}
              value={outcomes}
              disabled={disabled}
              placeholder={t("outcomesPlaceholder")}
              onChange={(e) => setOutcomes(e.target.value)}
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="course-level">{t("levelLabel")}</Label>
              <Select
                value={level}
                disabled={disabled}
                onValueChange={setLevel}
              >
                <SelectTrigger id="course-level">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {LEVELS.map((l) => (
                    <SelectItem key={l} value={l}>
                      {t(`level.${l}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="course-passrate">{t("passRateLabel")}</Label>
              <Input
                id="course-passrate"
                type="number"
                min={1}
                max={100}
                value={passRate}
                disabled={disabled}
                onChange={(e) => setPassRate(e.target.value)}
              />
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t("visibilityTitle")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex items-center justify-between gap-4">
            <Label htmlFor="course-restricted" className="font-normal">
              {t("restrictedLabel")}
            </Label>
            <Switch
              id="course-restricted"
              checked={restricted}
              disabled={disabled}
              onCheckedChange={setRestricted}
            />
          </div>
          {!restricted ? (
            <p className="text-muted-foreground text-sm">{t("visibleToAll")}</p>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              <fieldset className="space-y-1.5">
                <legend className="text-sm font-medium">
                  {t("departments")}
                </legend>
                {options?.departments.length === 0 && (
                  <p className="text-muted-foreground text-xs">
                    {t("noDepartments")}
                  </p>
                )}
                {options?.departments.map((d) => (
                  <label key={d.id} className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      disabled={disabled}
                      checked={rules.has(`DEPARTMENT:${d.id}`)}
                      onChange={(e) =>
                        toggleRule(`DEPARTMENT:${d.id}`, e.target.checked)
                      }
                    />
                    {d.name}
                  </label>
                ))}
              </fieldset>
              <fieldset className="space-y-1.5">
                <legend className="text-sm font-medium">{t("groups")}</legend>
                {options?.groups.length === 0 && (
                  <p className="text-muted-foreground text-xs">
                    {t("noGroups")}
                  </p>
                )}
                {options?.groups.map((g) => (
                  <label key={g.id} className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      disabled={disabled}
                      checked={rules.has(`GROUP:${g.id}`)}
                      onChange={(e) =>
                        toggleRule(`GROUP:${g.id}`, e.target.checked)
                      }
                    />
                    {g.name}
                  </label>
                ))}
              </fieldset>
            </div>
          )}
          {restricted && rules.size === 0 && (
            <p className="text-sm text-amber-700">{t("nobodySees")}</p>
          )}
        </CardContent>
      </Card>

      {!disabled && (
        <Button onClick={save} disabled={saving || !title.trim()}>
          {tc("save")}
        </Button>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t("instructorsTitle")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <ul className="flex flex-wrap gap-2">
            {course.instructors.map((p) => (
              <li key={p.id}>
                <Badge variant="outline" className="gap-1">
                  {p.id === course.owner.id
                    ? t("instructorOwner", { name: p.displayName })
                    : p.displayName}
                  {p.id !== course.owner.id && !disabled && (
                    <button
                      type="button"
                      aria-label={t("removeInstructorLabel", {
                        name: p.displayName,
                      })}
                      className="hover:text-destructive"
                      onClick={() => void removeInstructor(p.id)}
                    >
                      <X className="size-3" aria-hidden />
                    </button>
                  )}
                </Badge>
              </li>
            ))}
          </ul>
          {!disabled && (
            <UserPicker
              placeholder={t("instructorSearchPlaceholder")}
              searchUrl={(q) => `/api/v1/people?q=${encodeURIComponent(q)}`}
              onSelect={(u) => void addInstructor(u.id)}
            />
          )}
          {course.owner.id !== currentUserId && (
            <p className="text-muted-foreground text-xs">
              {t("courseOwner", { name: course.owner.displayName })}
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
