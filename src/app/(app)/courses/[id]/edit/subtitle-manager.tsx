"use client";

import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  ApiError,
  CSRF_COOKIE_NAME,
  deleteJson,
  getCsrfToken,
  getJson,
} from "@/lib/api-client";

interface Track {
  id: string;
  language: string;
  label: string;
}

/** WebVTT subtitle tracks for one video: list, add or replace, remove. */
export function SubtitleManager({
  videoId,
  lessonTitle,
}: {
  videoId: string;
  lessonTitle: string;
}) {
  const t = useTranslations("editor");
  const tc = useTranslations("common");
  const [tracks, setTracks] = useState<Track[]>([]);
  const [language, setLanguage] = useState("tr");
  const [label, setLabel] = useState(t("subtitleDefaultLabel"));
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const v = await getJson<{ subtitles: Track[] }>(
        `/api/v1/videos/${videoId}`,
      );
      setTracks(v.subtitles);
    } catch {
      /* the list stays as it was */
    }
  }, [videoId]);
  useEffect(() => {
    void load();
  }, [load]);

  async function add(file: File) {
    setError(null);
    const token = getCsrfToken(CSRF_COOKIE_NAME);
    const res = await fetch(
      `/api/v1/videos/${videoId}/subtitles?language=${encodeURIComponent(language)}&label=${encodeURIComponent(label)}`,
      {
        method: "PUT",
        credentials: "same-origin",
        headers: token ? { "X-CSRF-Token": token } : {},
        body: file,
      },
    );
    const json = await res.json();
    if (!res.ok) setError(new ApiError(json.error).message);
    else setTracks(json.data);
  }

  async function remove(lang: string) {
    setError(null);
    try {
      setTracks(
        await deleteJson<Track[]>(
          `/api/v1/videos/${videoId}/subtitles/${lang}`,
          {
            csrfCookieName: CSRF_COOKIE_NAME,
          },
        ),
      );
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : t("subtitleDeleteFailed"),
      );
    }
  }

  return (
    <details className="w-full text-xs">
      <summary className="cursor-pointer">
        {tracks.length > 0
          ? t("subtitlesCount", { count: tracks.length })
          : t("subtitles")}
      </summary>
      <div className="mt-2 space-y-2">
        {tracks.map((track) => (
          <div key={track.id} className="flex items-center gap-2">
            <span>
              {track.label} ({track.language})
            </span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label={t("subtitleDeleteLabel", {
                title: lessonTitle,
                label: track.label,
              })}
              onClick={() => void remove(track.language)}
            >
              {tc("delete")}
            </Button>
          </div>
        ))}
        <div className="flex flex-wrap items-center gap-2">
          <Input
            className="h-8 w-16"
            aria-label={t("subtitleLanguageLabel", { title: lessonTitle })}
            value={language}
            maxLength={10}
            onChange={(e) => setLanguage(e.target.value.trim().toLowerCase())}
          />
          <Input
            className="h-8 w-32"
            aria-label={t("subtitleLabelLabel", { title: lessonTitle })}
            value={label}
            maxLength={60}
            onChange={(e) => setLabel(e.target.value)}
          />
          <input
            type="file"
            accept=".vtt,text/vtt"
            aria-label={t("vttFileLabel", { title: lessonTitle })}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void add(f);
              e.target.value = "";
            }}
          />
        </div>
        {error && (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        )}
      </div>
    </details>
  );
}
