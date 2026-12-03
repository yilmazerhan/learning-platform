"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Hls from "hls.js";
import {
  Captions,
  Maximize,
  Pause,
  Play,
  Volume2,
  VolumeX,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";

export interface PlayerSubtitle {
  language: string;
  label: string;
}

const CORNERS = [
  "top-3 left-3",
  "top-3 right-3",
  "bottom-16 right-3",
  "bottom-16 left-3",
];
const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 3, 4];

function clock(sec: number): string {
  if (!Number.isFinite(sec)) return "0:00";
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/**
 * The lesson player. The native controls are replaced because they offer a
 * download entry and no quality or speed ceiling; everything here is keyboard
 * reachable. The watermark deters recording the screen but cannot prevent it.
 */
export function VideoPlayer({
  videoId,
  title,
  watermark,
  maxRate,
  subtitles,
  startAt = 0,
  furthestAt,
  allowSeekAhead = false,
  onEnded,
  onSignal,
  signalIntervalSec = 15,
}: {
  videoId: string;
  title: string;
  watermark: string;
  maxRate: number;
  subtitles: PlayerSubtitle[];
  startAt?: number;
  /** Furthest second already watched in an earlier visit; defaults to `startAt`. */
  furthestAt?: number;
  /** When false, the learner cannot jump past the furthest point already played. */
  allowSeekAhead?: boolean;
  onEnded?: () => void;
  /**
   * Called with the stretches actually played since the last call (media
   * seconds), the current position, and whether playback has ended. An empty
   * list is the "I started playing" signal. A rejected promise keeps the
   * stretches to send again later.
   */
  onSignal?: (report: {
    intervals: [number, number][];
    position: number;
    ended: boolean;
  }) => Promise<void>;
  signalIntervalSec?: number;
}) {
  const t = useTranslations("player");
  const box = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const hls = useRef<Hls | null>(null);
  const furthest = useRef(furthestAt ?? startAt);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(startAt);
  const [duration, setDuration] = useState(0);
  const [muted, setMuted] = useState(false);
  const [rate, setRate] = useState(1);
  const [levels, setLevels] = useState<{ index: number; height: number }[]>([]);
  const [level, setLevel] = useState(-1);
  const [caption, setCaption] = useState("");
  const [corner, setCorner] = useState(0);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  const src = `/api/v1/videos/${videoId}/hls/master.m3u8`;

  useEffect(() => {
    const el = video.current;
    if (!el) return;
    setFailed(false);
    const resume = () => {
      if (startAt > 0) el.currentTime = startAt;
    };
    if (Hls.isSupported()) {
      const instance = new Hls({ enableWorker: true });
      hls.current = instance;
      instance.on(Hls.Events.MANIFEST_PARSED, (_e, data) => {
        setLevels(data.levels.map((l, index) => ({ index, height: l.height })));
        resume();
      });
      instance.on(Hls.Events.ERROR, (_e, data) => {
        if (!data.fatal) return;
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR) instance.startLoad();
        else if (data.type === Hls.ErrorTypes.MEDIA_ERROR)
          instance.recoverMediaError();
        else setFailed(true);
      });
      instance.loadSource(src);
      instance.attachMedia(el);
      return () => {
        instance.destroy();
        hls.current = null;
      };
    }
    if (el.canPlayType("application/vnd.apple.mpegurl")) {
      el.src = src;
      el.addEventListener("loadedmetadata", resume, { once: true });
      return () => el.removeAttribute("src");
    }
    setFailed(true);
  }, [src, startAt, attempt]);

  // Move the watermark now and then so one crop cannot remove it.
  useEffect(() => {
    const t = setInterval(
      () => setCorner((c) => (c + 1) % CORNERS.length),
      30_000,
    );
    return () => clearInterval(t);
  }, []);

  // ---- watch tracking: report the stretches really played ----
  const segment = useRef<number | null>(null); // start of the stretch being played
  const lastTime = useRef(startAt);
  const pending = useRef<[number, number][]>([]);
  const sending = useRef<Promise<void>>(Promise.resolve());
  const signalRef = useRef(onSignal);
  signalRef.current = onSignal;

  const closeSegment = useCallback(() => {
    const start = segment.current;
    if (start !== null && lastTime.current - start >= 0.25) {
      pending.current.push([start, lastTime.current]);
    }
    segment.current = null;
  }, []);

  const flush = useCallback((ended = false) => {
    const report = signalRef.current;
    if (!report) return;
    const batch = pending.current.splice(0);
    sending.current = sending.current.then(() =>
      report({ intervals: batch, position: lastTime.current, ended }).catch(
        () => {
          // Keep what was not delivered; it goes out with the next report.
          pending.current.unshift(...batch);
        },
      ),
    );
  }, []);

  const tracking = Boolean(onSignal);
  useEffect(() => {
    if (!tracking) return;
    const timer = setInterval(() => {
      if (segment.current === null) return;
      closeSegment();
      segment.current = lastTime.current;
      flush();
    }, signalIntervalSec * 1000);
    const hide = () => {
      if (
        document.visibilityState === "hidden" ||
        document.visibilityState === undefined
      ) {
        closeSegment();
        if (!video.current?.paused) segment.current = lastTime.current;
        flush();
      }
    };
    document.addEventListener("visibilitychange", hide);
    window.addEventListener("pagehide", hide);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", hide);
      window.removeEventListener("pagehide", hide);
      closeSegment();
      flush();
    };
  }, [tracking, signalIntervalSec, closeSegment, flush]);

  const seek = useCallback(
    (to: number) => {
      const el = video.current;
      if (!el) return;
      const limit = allowSeekAhead
        ? duration
        : Math.min(duration, furthest.current + 1);
      el.currentTime = Math.max(0, Math.min(to, limit || to));
    },
    [allowSeekAhead, duration],
  );

  const toggle = useCallback(() => {
    const el = video.current;
    if (!el) return;
    if (el.paused) void el.play();
    else el.pause();
  }, []);

  function setCaptionTrack(language: string) {
    setCaption(language);
    const tracks = video.current?.textTracks;
    if (!tracks) return;
    for (const t of Array.from(tracks)) {
      t.mode = t.language === language ? "showing" : "disabled";
    }
  }

  function onKey(e: React.KeyboardEvent) {
    // Let native widgets (selects, the slider) keep their own keys.
    const tag = (e.target as HTMLElement).tagName;
    if (tag === "SELECT" || tag === "INPUT") return;
    const el = video.current;
    if (!el) return;
    switch (e.key) {
      case " ":
      case "k":
        if (tag === "BUTTON" && e.key === " ") return;
        e.preventDefault();
        toggle();
        break;
      case "ArrowLeft":
        e.preventDefault();
        seek(el.currentTime - 5);
        break;
      case "ArrowRight":
        e.preventDefault();
        seek(el.currentTime + 5);
        break;
      case "j":
        seek(el.currentTime - 10);
        break;
      case "l":
        seek(el.currentTime + 10);
        break;
      case "m":
        el.muted = !el.muted;
        break;
      case "f":
        void (document.fullscreenElement
          ? document.exitFullscreen()
          : box.current?.requestFullscreen());
        break;
      case "c":
        if (subtitles.length > 0)
          setCaptionTrack(caption ? "" : subtitles[0].language);
        break;
    }
  }

  const speeds = SPEEDS.filter((s) => s <= maxRate);

  if (failed) {
    return (
      <div
        role="alert"
        className="bg-muted flex aspect-video flex-col items-center justify-center gap-3 rounded-lg border text-sm"
      >
        {t("failed")}
        <Button
          variant="outline"
          size="sm"
          onClick={() => setAttempt((a) => a + 1)}
        >
          {t("retry")}
        </Button>
      </div>
    );
  }

  return (
    <div
      ref={box}
      role="group"
      aria-label={t("label", { title })}
      tabIndex={0}
      onKeyDown={onKey}
      onContextMenu={(e) => e.preventDefault()}
      className="focus-visible:ring-ring relative overflow-hidden rounded-lg bg-black outline-none focus-visible:ring-2"
    >
      <video
        ref={video}
        className="aspect-video w-full"
        poster={`/api/v1/videos/${videoId}/poster`}
        playsInline
        disablePictureInPicture
        controlsList="nodownload noplaybackrate"
        crossOrigin="use-credentials"
        onClick={toggle}
        onPlay={(e) => {
          setPlaying(true);
          lastTime.current = e.currentTarget.currentTime;
          segment.current = lastTime.current;
          flush(); // "started playing": opens the session
        }}
        onPause={() => {
          setPlaying(false);
          closeSegment();
          flush();
        }}
        onEnded={(e) => {
          lastTime.current = e.currentTarget.duration;
          closeSegment();
          flush(true);
          onEnded?.();
        }}
        onSeeked={(e) => {
          lastTime.current = e.currentTarget.currentTime;
          if (!e.currentTarget.paused) segment.current = lastTime.current;
        }}
        onLoadedMetadata={(e) => setDuration(e.currentTarget.duration)}
        onDurationChange={(e) => setDuration(e.currentTarget.duration)}
        onVolumeChange={(e) => setMuted(e.currentTarget.muted)}
        onTimeUpdate={(e) => {
          const t = e.currentTarget.currentTime;
          setTime(t);
          if (!e.currentTarget.seeking && segment.current !== null)
            lastTime.current = t;
          // Natural playback advances the frontier; a jump does not.
          if (t > furthest.current && t - furthest.current < 3)
            furthest.current = t;
        }}
        onSeeking={(e) => {
          closeSegment(); // what was played up to the jump
          flush();
          const el = e.currentTarget;
          if (!allowSeekAhead && el.currentTime > furthest.current + 1) {
            el.currentTime = furthest.current;
          }
        }}
      >
        {subtitles.map((s) => (
          <track
            key={s.language}
            kind="subtitles"
            srcLang={s.language}
            label={s.label}
            src={`/api/v1/videos/${videoId}/subtitles/${s.language}`}
          />
        ))}
      </video>

      <span
        aria-hidden
        className={`pointer-events-none absolute ${CORNERS[corner]} text-xs font-medium text-white/40 select-none`}
      >
        {watermark}
      </span>

      <div className="flex flex-wrap items-center gap-2 bg-black/80 px-3 py-2 text-xs text-white">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-8 text-white hover:bg-white/20 hover:text-white"
          aria-label={playing ? t("pause") : t("play")}
          onClick={toggle}
        >
          {playing ? <Pause aria-hidden /> : <Play aria-hidden />}
        </Button>
        <span className="tabular-nums" aria-hidden>
          {clock(time)} / {clock(duration)}
        </span>
        <input
          type="range"
          min={0}
          max={Math.max(1, Math.floor(duration))}
          step={1}
          value={Math.floor(time)}
          onChange={(e) => seek(Number(e.target.value))}
          aria-label={t("position")}
          aria-valuetext={`${clock(time)} / ${clock(duration)}`}
          className="min-w-24 flex-1"
        />
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-8 text-white hover:bg-white/20 hover:text-white"
          aria-label={muted ? t("unmute") : t("mute")}
          onClick={() => {
            if (video.current) video.current.muted = !video.current.muted;
          }}
        >
          {muted ? <VolumeX aria-hidden /> : <Volume2 aria-hidden />}
        </Button>
        <select
          aria-label={t("speed")}
          value={rate}
          className="rounded bg-white/10 px-1 py-1"
          onChange={(e) => {
            const r = Number(e.target.value);
            setRate(r);
            if (video.current) video.current.playbackRate = r;
          }}
        >
          {speeds.map((s) => (
            <option key={s} value={s} className="text-black">
              {s}x
            </option>
          ))}
        </select>
        {levels.length > 1 && (
          <select
            aria-label={t("quality")}
            value={level}
            className="rounded bg-white/10 px-1 py-1"
            onChange={(e) => {
              const l = Number(e.target.value);
              setLevel(l);
              if (hls.current) hls.current.currentLevel = l;
            }}
          >
            <option value={-1} className="text-black">
              {t("auto")}
            </option>
            {levels.map((l) => (
              <option key={l.index} value={l.index} className="text-black">
                {l.height}p
              </option>
            ))}
          </select>
        )}
        {subtitles.length > 0 && (
          <label className="flex items-center gap-1">
            <Captions className="size-4" aria-hidden />
            <select
              aria-label={t("captions")}
              value={caption}
              className="rounded bg-white/10 px-1 py-1"
              onChange={(e) => setCaptionTrack(e.target.value)}
            >
              <option value="" className="text-black">
                {t("captionsOff")}
              </option>
              {subtitles.map((s) => (
                <option
                  key={s.language}
                  value={s.language}
                  className="text-black"
                >
                  {s.label}
                </option>
              ))}
            </select>
          </label>
        )}
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-8 text-white hover:bg-white/20 hover:text-white"
          aria-label={t("fullscreen")}
          onClick={() => void box.current?.requestFullscreen()}
        >
          <Maximize aria-hidden />
        </Button>
      </div>
    </div>
  );
}
