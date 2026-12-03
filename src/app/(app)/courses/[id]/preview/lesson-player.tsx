"use client";

import { useEffect, useState } from "react";
import { Video as VideoIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { ApiError, getJson } from "@/lib/api-client";
import {
  VideoPlayer,
  type PlayerSubtitle,
} from "@/components/app/video-player";

interface PreviewLesson {
  id: string;
  title: string;
  videoId: string | null;
  ready: boolean;
}

function Player({
  lesson,
  watermark,
  maxRate,
}: {
  lesson: PreviewLesson & { videoId: string };
  watermark: string;
  maxRate: number;
}) {
  const t = useTranslations("preview");
  const tc = useTranslations("common");
  const [subtitles, setSubtitles] = useState<PlayerSubtitle[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    getJson<{ subtitles: PlayerSubtitle[] }>(`/api/v1/videos/${lesson.videoId}`)
      .then((v) => setSubtitles(v.subtitles))
      .catch((e) =>
        setError(e instanceof ApiError ? e.message : t("videoLoadFailed")),
      );
  }, [lesson.videoId, t]);
  if (error)
    return (
      <p role="alert" className="text-destructive text-sm">
        {error}
      </p>
    );
  if (!subtitles)
    return <p className="text-muted-foreground text-sm">{tc("loading")}</p>;
  return (
    <VideoPlayer
      videoId={lesson.videoId}
      title={lesson.title}
      watermark={watermark}
      maxRate={maxRate}
      subtitles={subtitles}
      allowSeekAhead
    />
  );
}

/** A lesson row in the preview: ready videos open in the real player, so an instructor sees what a participant gets. */
export function PreviewLessonList({
  lessons,
  watermark,
  maxRate,
}: {
  lessons: PreviewLesson[];
  watermark: string;
  maxRate: number;
}) {
  const t = useTranslations("preview");
  const [open, setOpen] = useState<string | null>(null);
  return (
    <ul className="divide-y">
      {lessons.map((l) => (
        <li key={l.id} className="space-y-2 px-3 py-2 text-sm">
          <div className="flex items-center gap-2">
            <VideoIcon className="text-muted-foreground size-4" aria-hidden />
            {l.ready && l.videoId ? (
              <button
                type="button"
                className="text-left hover:underline"
                aria-expanded={open === l.id}
                onClick={() => setOpen(open === l.id ? null : l.id)}
              >
                {l.title}
              </button>
            ) : (
              <span>{l.title}</span>
            )}
            {!l.ready && (
              <span className="text-muted-foreground text-xs">
                {l.videoId ? t("videoPreparing") : t("videoMissing")}
              </span>
            )}
          </div>
          {open === l.id && l.videoId && (
            <Player
              lesson={{ ...l, videoId: l.videoId }}
              watermark={watermark}
              maxRate={maxRate}
            />
          )}
        </li>
      ))}
    </ul>
  );
}
