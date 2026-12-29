/**
 * The only file that runs ffprobe/ffmpeg. Arguments are always passed as an
 * array to `spawn` (never through a shell) and file paths are ones this
 * module generated, never user-supplied names.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { config } from "@/server/config";

export interface ProbeResult {
  durationSec: number;
  width: number;
  height: number;
  videoCodec: string;
  hasAudio: boolean;
}

export class MediaInvalidError extends Error {}

const children = new Set<ChildProcess>();

/**
 * Input hardening for a file that came from a user: only local files and
 * pipes may be opened (no http/tcp/concat/subfile tricks through a crafted
 * playlist), and only the demuxers of the accepted containers (mp4/mov,
 * Matroska/WebM; see ALLOWED_EXTENSIONS in upload.ts) may parse it. These are
 * input options, so they go before `-i`.
 */
const INPUT_GUARD = [
  "-protocol_whitelist",
  "file,pipe",
  "-format_whitelist",
  "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm",
];

/** Larger than 8K (7680x4320) is refused before any transcoding starts. */
const MAX_WIDTH = 7680;
const MAX_HEIGHT = 4320;

/** Called on worker shutdown so no ffmpeg keeps running with nobody watching it. */
export function killAllMedia(): void {
  for (const child of children) child.kill("SIGKILL");
}

/**
 * The child gets an explicit minimal environment: ffmpeg/ffprobe parse
 * untrusted uploads and must never see SESSION_SECRET, SECRETS_KEY or
 * DATABASE_URL.
 */
export function childEnv(): NodeJS.ProcessEnv {
  return {
    PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin",
    LANG: "C",
    NODE_ENV: process.env.NODE_ENV, // typed as required by @types/node; not a secret
  };
}

function run(
  bin: string,
  args: string[],
  opts: { onStdoutLine?: (line: string) => void; timeoutMs?: number } = {},
): Promise<{
  code: number;
  stdout: string;
  stderrTail: string;
  timedOut: boolean;
}> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, {
      stdio: ["ignore", "pipe", "pipe"],
      env: childEnv(),
    });
    children.add(child);
    let stdout = "";
    let stderrTail = "";
    let buffer = "";
    let timedOut = false;
    const timer = opts.timeoutMs
      ? setTimeout(() => {
          timedOut = true;
          child.kill("SIGKILL");
        }, opts.timeoutMs)
      : null;

    child.stdout.on("data", (chunk: Buffer) => {
      const text = chunk.toString("utf8");
      if (opts.onStdoutLine) {
        buffer += text;
        let nl: number;
        while ((nl = buffer.indexOf("\n")) >= 0) {
          opts.onStdoutLine(buffer.slice(0, nl).trim());
          buffer = buffer.slice(nl + 1);
        }
      } else if (stdout.length < 1_000_000) {
        stdout += text;
      }
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderrTail = (stderrTail + chunk.toString("utf8")).slice(-2000);
    });
    child.on("error", (err) => {
      children.delete(child);
      if (timer) clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code) => {
      children.delete(child);
      if (timer) clearTimeout(timer);
      resolve({ code: code ?? -1, stdout, stderrTail, timedOut });
    });
  });
}

/** Reads container and stream facts; rejects anything that is not a playable video. */
export async function probe(path: string): Promise<ProbeResult> {
  let result;
  try {
    result = await run(
      config.FFPROBE_PATH,
      [
        "-v",
        "error",
        "-print_format",
        "json",
        "-show_format",
        "-show_streams",
        ...INPUT_GUARD,
        path,
      ],
      { timeoutMs: 60_000 },
    );
  } catch {
    throw new MediaInvalidError("Video çözümleyici çalıştırılamadı.");
  }
  if (result.code !== 0) {
    throw new MediaInvalidError("Dosya geçerli bir video değil veya bozuk.");
  }
  let json: {
    format?: { duration?: string };
    streams?: Array<{
      codec_type?: string;
      codec_name?: string;
      width?: number;
      height?: number;
      duration?: string;
    }>;
  };
  try {
    json = JSON.parse(result.stdout);
  } catch {
    throw new MediaInvalidError("Dosya geçerli bir video değil veya bozuk.");
  }
  const video = json.streams?.find(
    (s) => s.codec_type === "video" && s.width && s.height,
  );
  if (!video?.width || !video.height) {
    throw new MediaInvalidError(
      "Dosyada görüntü akışı yok (yalnızca ses olabilir).",
    );
  }
  if (video.width > MAX_WIDTH || video.height > MAX_HEIGHT) {
    throw new MediaInvalidError(
      "Videonun çözünürlüğü 8K (7680x4320) sınırını aşıyor.",
    );
  }
  const duration = Number(json.format?.duration ?? video.duration);
  if (!Number.isFinite(duration) || duration <= 0) {
    throw new MediaInvalidError("Videonun süresi okunamadı.");
  }
  return {
    durationSec: duration,
    width: video.width,
    height: video.height,
    videoCodec: video.codec_name ?? "unknown",
    hasAudio: !!json.streams?.some((s) => s.codec_type === "audio"),
  };
}

/** Bitrate (bits/s) for a given output height; a sensible H.264 ladder. */
export function bitrateFor(height: number): number {
  if (height <= 240) return 400_000;
  if (height <= 360) return 800_000;
  if (height <= 480) return 1_400_000;
  if (height <= 720) return 2_800_000;
  if (height <= 1080) return 5_000_000;
  if (height <= 1440) return 9_000_000;
  return 16_000_000;
}

/**
 * Which heights to produce: every configured height not taller than the
 * source (never upscale), and if the source is smaller than all of them,
 * just the source's own height so there is always at least one rendition.
 */
export function planRenditions(
  sourceHeight: number,
  configured: number[],
): number[] {
  const evenSource = sourceHeight - (sourceHeight % 2);
  const wanted = [...new Set(configured)]
    .sort((a, b) => a - b)
    .filter((h) => h <= sourceHeight);
  return wanted.length > 0 ? wanted : [Math.max(evenSource, 2)];
}

export interface TranscodeOptions {
  input: string;
  outDir: string;
  heights: number[];
  hasAudio: boolean;
  durationSec: number;
  onProgress: (fraction: number) => void;
}

export async function transcodeToHls(opts: TranscodeOptions): Promise<void> {
  const { heights, hasAudio } = opts;
  const n = heights.length;
  const seg = config.HLS_SEGMENT_SECONDS;

  const split = `[0:v]split=${n}${heights.map((_, i) => `[s${i}]`).join("")}`;
  const scales = heights.map(
    (h, i) => `[s${i}]scale=-2:${h}:flags=lanczos,format=yuv420p[v${i}]`,
  );
  const filter = [split, ...scales].join(";");

  const args = [
    "-hide_banner",
    "-nostdin",
    "-y",
    ...INPUT_GUARD,
    "-i",
    opts.input,
    "-filter_complex",
    filter,
  ];
  heights.forEach((h, i) => {
    const rate = bitrateFor(h);
    args.push(
      "-map",
      `[v${i}]`,
      `-c:v:${i}`,
      "libx264",
      `-preset:v:${i}`,
      config.VIDEO_X264_PRESET,
      `-profile:v:${i}`,
      h >= 720 ? "high" : "main",
      `-b:v:${i}`,
      String(rate),
      `-maxrate:v:${i}`,
      String(Math.round(rate * 1.07)),
      `-bufsize:v:${i}`,
      String(Math.round(rate * 1.5)),
    );
  });
  // A keyframe at every segment boundary, whatever the source frame rate.
  args.push(
    "-force_key_frames",
    `expr:gte(t,n_forced*${seg})`,
    "-sc_threshold",
    "0",
  );
  if (hasAudio) {
    heights.forEach((_, i) => {
      args.push(
        "-map",
        "0:a:0",
        `-c:a:${i}`,
        "aac",
        `-b:a:${i}`,
        "128k",
        `-ac:a:${i}`,
        "2",
      );
    });
  }
  const varMap = heights
    .map((_, i) => (hasAudio ? `v:${i},a:${i}` : `v:${i}`))
    .join(" ");
  args.push(
    "-f",
    "hls",
    "-hls_time",
    String(seg),
    "-hls_playlist_type",
    "vod",
    "-hls_segment_type",
    "mpegts",
    "-hls_flags",
    "independent_segments",
    "-master_pl_name",
    "master.m3u8",
    "-hls_segment_filename",
    `${opts.outDir}/v%v/seg_%05d.ts`,
    "-var_stream_map",
    varMap,
    "-progress",
    "pipe:1",
    `${opts.outDir}/v%v/index.m3u8`,
  );

  const result = await run(config.FFMPEG_PATH, args, {
    timeoutMs: config.VIDEO_TRANSCODE_TIMEOUT_SEC * 1000,
    onStdoutLine: (line) => {
      const m = /^out_time_(?:us|ms)=(\d+)$/.exec(line);
      if (m && opts.durationSec > 0) {
        // Both keys are in microseconds in practice.
        opts.onProgress(Math.min(1, Number(m[1]) / 1e6 / opts.durationSec));
      }
    },
  });
  if (result.timedOut) {
    throw new MediaInvalidError("Dönüştürme zaman aşımına uğradı.");
  }
  if (result.code !== 0) {
    throw new MediaInvalidError(
      `Dönüştürme başarısız: ${result.stderrTail.trim().split("\n").slice(-3).join(" | ")}`,
    );
  }
}

export async function extractPoster(
  input: string,
  output: string,
  durationSec: number,
): Promise<void> {
  const at = Math.min(5, durationSec / 2);
  const result = await run(
    config.FFMPEG_PATH,
    [
      "-hide_banner",
      "-nostdin",
      "-y",
      "-ss",
      String(at),
      ...INPUT_GUARD,
      "-i",
      input,
      "-frames:v",
      "1",
      "-vf",
      "scale=-2:360",
      "-q:v",
      "4",
      output,
    ],
    { timeoutMs: 120_000 },
  );
  if (result.code !== 0) {
    throw new MediaInvalidError("Kapak görseli üretilemedi.");
  }
}
