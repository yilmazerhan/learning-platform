/** Tiny real videos for media tests, generated with the installed ffmpeg. */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const dir = mkdtempSync(path.join(tmpdir(), "lms-fixtures-"));

function make(name: string, args: string[]): Buffer {
  const out = path.join(dir, name);
  execFileSync(
    "ffmpeg",
    ["-hide_banner", "-loglevel", "error", "-y", ...args, out],
    {
      stdio: "ignore",
    },
  );
  return readFileSync(out);
}

/** 2 seconds, `height`p, with a sine-wave audio track. */
export function video(height: number, opts: { audio?: boolean } = {}): Buffer {
  const width = Math.round((height * 16) / 9 / 2) * 2;
  const audio = opts.audio ?? true;
  return make(`v${height}${audio ? "a" : ""}.mp4`, [
    "-f",
    "lavfi",
    "-i",
    `testsrc=size=${width}x${height}:rate=25:duration=2`,
    ...(audio ? ["-f", "lavfi", "-i", "sine=frequency=440:duration=2"] : []),
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    ...(audio ? ["-c:a", "aac", "-shortest"] : ["-an"]),
  ]);
}

export function audioOnly(): Buffer {
  return make("a.mp4", [
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=440:duration=2",
    "-c:a",
    "aac",
  ]);
}

/** A file that starts like an MP4 but is not one. */
export function fakeMp4(): Buffer {
  const header = Buffer.from([
    0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32,
  ]);
  return Buffer.concat([header, Buffer.alloc(2000, 7)]);
}

export function textFile(content = "hello"): Buffer {
  const out = path.join(dir, "t.txt");
  writeFileSync(out, content);
  return Buffer.from(content);
}
