"use client";

import { useEffect, useRef, useState } from "react";
import { Upload, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { ApiError, getJson } from "@/lib/api-client";
import { uploadVideo } from "@/lib/chunked-upload";
import type { LessonVideoDto } from "@/modules/catalog";
import { SubtitleManager } from "./subtitle-manager";

const POLL_MS = 3000;

function minutes(sec: number | null): string {
  if (sec === null) return "";
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

/** The video part of a lesson row: pick a file, watch it upload, then watch it get prepared. */
export function LessonVideo({
  lessonId,
  lessonTitle,
  video,
  disabled,
  onChanged,
  onRemove,
}: {
  lessonId: string;
  lessonTitle: string;
  video: LessonVideoDto | null;
  disabled: boolean;
  /** Re-read the course (a new video was attached, or processing finished). */
  onChanged: () => Promise<void>;
  onRemove: () => Promise<void>;
}) {
  const t = useTranslations("editor");
  const input = useRef<HTMLInputElement>(null);
  const abort = useRef<AbortController | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const busy = video?.status === "UPLOADED" || video?.status === "PROCESSING";
  const videoId = video?.id;

  useEffect(() => {
    if (!busy || !videoId) return;
    const timer = setInterval(async () => {
      try {
        const v = await getJson<{ status: string; progressPercent: number }>(
          `/api/v1/videos/${videoId}`,
        );
        if (
          v.status !== video?.status ||
          v.progressPercent !== video?.progressPercent
        ) {
          await onChanged();
        }
      } catch {
        /* a failed poll is retried on the next tick */
      }
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [busy, videoId, video?.status, video?.progressPercent, onChanged]);

  async function pick(file: File) {
    setError(null);
    setProgress(0);
    abort.current = new AbortController();
    try {
      await uploadVideo(lessonId, file, setProgress, abort.current.signal);
      await onChanged();
    } catch (err) {
      if (!(err instanceof ApiError && err.code === "ABORTED")) {
        setError(err instanceof ApiError ? err.message : t("uploadFailed"));
      }
    } finally {
      setProgress(null);
      abort.current = null;
      if (input.current) input.current.value = "";
    }
  }

  if (progress !== null) {
    const pct = Math.round(progress * 100);
    return (
      <span className="flex items-center gap-2 text-xs">
        <progress
          value={pct}
          max={100}
          aria-label={t("uploading", { title: lessonTitle })}
          className="h-2 w-28"
        />
        <span>{t("percent", { value: pct })}</span>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-6"
          aria-label={t("cancelUpload", { title: lessonTitle })}
          onClick={() => abort.current?.abort()}
        >
          <X aria-hidden />
        </Button>
      </span>
    );
  }

  return (
    <span className="flex flex-wrap items-center gap-2 text-xs">
      {!video && <span className="text-muted-foreground">{t("noVideo")}</span>}
      {video?.status === "UPLOADED" && <span>{t("queued")}</span>}
      {video?.status === "PROCESSING" && (
        <span role="status">
          {t("processing", { value: video.progressPercent })}
        </span>
      )}
      {video?.status === "READY" && (
        <span className="text-muted-foreground">
          {video.originalName} · {minutes(video.durationSec)}
        </span>
      )}
      {video?.status === "FAILED" && (
        <span role="alert" className="text-destructive">
          {video.error
            ? t("processingFailedWith", { error: video.error })
            : t("processingFailed")}
        </span>
      )}
      {error && (
        <span role="alert" className="text-destructive">
          {error}
        </span>
      )}
      {!disabled && (
        <>
          <input
            ref={input}
            type="file"
            accept=".mp4,.m4v,.mov,.webm,.mkv,video/*"
            className="sr-only"
            aria-label={t("videoFileLabel", { title: lessonTitle })}
            tabIndex={-1}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void pick(f);
            }}
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={video?.status === "PROCESSING"}
            onClick={() => input.current?.click()}
          >
            <Upload aria-hidden />{" "}
            {video ? t("replaceVideo") : t("uploadVideo")}
          </Button>
          {video && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={video?.status === "PROCESSING"}
              aria-label={t("removeVideoLabel", { title: lessonTitle })}
              onClick={() => void onRemove()}
            >
              {t("removeVideo")}
            </Button>
          )}
        </>
      )}
      {video?.status === "READY" && !disabled && (
        <SubtitleManager videoId={video.id} lessonTitle={lessonTitle} />
      )}
    </span>
  );
}
