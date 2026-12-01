"use client";

import { useEffect, useState } from "react";
import { X } from "lucide-react";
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

const LEVELS = [
  { value: "BEGINNER", label: "Başlangıç" },
  { value: "INTERMEDIATE", label: "Orta" },
  { value: "ADVANCED", label: "İleri" },
] as const;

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
        title: "Geçme yüzdesi 1 ile 100 arasında olmalı.",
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
      toast({ title: "Kurs bilgileri kaydedildi." });
    } catch (err) {
      const detail =
        err instanceof ApiError && err.details?.[0]
          ? err.details[0].message
          : err instanceof ApiError
            ? err.message
            : "Kaydedilemedi.";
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
        title: err instanceof ApiError ? err.message : "Eklenemedi.",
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
        title: err instanceof ApiError ? err.message : "Çıkarılamadı.",
        variant: "destructive",
      });
    }
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Kurs bilgileri</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="course-title">Başlık</Label>
            <Input
              id="course-title"
              value={title}
              maxLength={200}
              disabled={disabled}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="course-category">Kategori</Label>
            <Select
              value={categoryId}
              disabled={disabled}
              onValueChange={setCategoryId}
            >
              <SelectTrigger id="course-category">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">Kategorisiz</SelectItem>
                {options?.categories.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="course-description">Açıklama</Label>
            <Textarea
              id="course-description"
              rows={5}
              value={description}
              disabled={disabled}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="course-outcomes">
              Kazanımlar (her satıra bir tane)
            </Label>
            <Textarea
              id="course-outcomes"
              rows={4}
              value={outcomes}
              disabled={disabled}
              placeholder="Bu kursu bitirenler neyi yapabilir olacak?"
              onChange={(e) => setOutcomes(e.target.value)}
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="course-level">Seviye</Label>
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
                    <SelectItem key={l.value} value={l.value}>
                      {l.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="course-passrate">
                Geçme yüzdesi (bölüm sınavları için varsayılan)
              </Label>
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
          <CardTitle className="text-base">Kimler görebilir</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex items-center justify-between gap-4">
            <Label htmlFor="course-restricted" className="font-normal">
              Yalnızca seçtiğim departman ve gruplar görsün
            </Label>
            <Switch
              id="course-restricted"
              checked={restricted}
              disabled={disabled}
              onCheckedChange={setRestricted}
            />
          </div>
          {!restricted ? (
            <p className="text-muted-foreground text-sm">
              Şu an kursu herkes görebilir.
            </p>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              <fieldset className="space-y-1.5">
                <legend className="text-sm font-medium">Departmanlar</legend>
                {options?.departments.length === 0 && (
                  <p className="text-muted-foreground text-xs">
                    Departman yok.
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
                <legend className="text-sm font-medium">Gruplar</legend>
                {options?.groups.length === 0 && (
                  <p className="text-muted-foreground text-xs">Grup yok.</p>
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
            <p className="text-sm text-amber-700">
              Hiçbir departman veya grup seçilmedi; kimse bu kursu göremez.
            </p>
          )}
        </CardContent>
      </Card>

      {!disabled && (
        <Button onClick={save} disabled={saving || !title.trim()}>
          Kaydet
        </Button>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Eğitmenler</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <ul className="flex flex-wrap gap-2">
            {course.instructors.map((p) => (
              <li key={p.id}>
                <Badge variant="outline" className="gap-1">
                  {p.displayName}
                  {p.id === course.owner.id ? " (sahibi)" : ""}
                  {p.id !== course.owner.id && !disabled && (
                    <button
                      type="button"
                      aria-label={`${p.displayName} eğitmenlikten çıkar`}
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
              placeholder="Ortak eğitmen ara (ad veya e-posta)…"
              searchUrl={(q) => `/api/v1/people?q=${encodeURIComponent(q)}`}
              onSelect={(u) => void addInstructor(u.id)}
            />
          )}
          {course.owner.id !== currentUserId && (
            <p className="text-muted-foreground text-xs">
              Bu kursun sahibi {course.owner.displayName}.
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
