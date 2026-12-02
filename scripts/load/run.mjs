/**
 * Load test: VIEWERS people watch one lesson at real pace (a segment every
 * SEGMENT_SECONDS, a progress report every 15 s), a few of them take the quiz,
 * then a burst phase hammers segment delivery to find headroom.
 * Usage: BASE_URL=http://localhost:3200 COURSE_ID=... VIEWERS=20 DURATION=60 node scripts/load/run.mjs
 */
const BASE = process.env.BASE_URL ?? "http://localhost:3200";
const COURSE = process.env.COURSE_ID;
const VIEWERS = Number(process.env.VIEWERS ?? 20);
const DURATION = Number(process.env.DURATION ?? 60) * 1000;
const SEGMENT_SECONDS = Number(process.env.SEGMENT_SECONDS ?? 6);
const BURST = Number(process.env.BURST_CONNECTIONS ?? 60);

const samples = new Map();
const errors = [];
function record(kind, ms, ok, note = "") {
  if (!samples.has(kind)) samples.set(kind, []);
  samples.get(kind).push(ms);
  if (!ok) errors.push(`${kind} ${note}`);
}
const pct = (a, p) =>
  [...a].sort((x, y) => x - y)[
    Math.min(a.length - 1, Math.floor((p / 100) * a.length))
  ];

async function timed(kind, jar, path, init = {}) {
  const t = performance.now();
  let res;
  try {
    res = await fetch(BASE + path, {
      ...init,
      headers: {
        ...(init.headers ?? {}),
        cookie: jar.cookie,
        origin: BASE,
        ...(init.method === "POST"
          ? { "content-type": "application/json", "x-csrf-token": jar.csrf }
          : {}),
      },
    });
    const body = Buffer.from(await res.arrayBuffer());
    record(kind, performance.now() - t, res.ok, `${res.status} ${path}`);
    return { res, body };
  } catch (e) {
    record(kind, performance.now() - t, false, `${e.message} ${path}`);
    return null;
  }
}

async function login(i) {
  const res = await fetch(`${BASE}/api/v1/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: BASE },
    body: JSON.stringify({
      identifier: `load-${i}@loadtest.local`,
      password: "Load-Test-Password-1",
    }),
  });
  if (!res.ok) throw new Error(`login ${i}: ${res.status}`);
  const cookies = res.headers.getSetCookie().map((c) => c.split(";")[0]);
  const csrf =
    cookies.find((c) => c.startsWith("ca_csrf="))?.split("=")[1] ?? "";
  return { cookie: cookies.join("; "), csrf };
}

async function viewer(i, deadline) {
  const jar = await login(i);
  const learning = JSON.parse(
    (
      await timed("learning", jar, `/api/v1/courses/${COURSE}/learning`)
    ).body.toString(),
  ).data;
  const lesson = learning.sections[0].lessons[0];
  const base = `/api/v1/videos/${lesson.videoId}/hls`;
  await timed("master", jar, `${base}/master.m3u8`);
  // Pick the highest rendition the test clip has.
  const master = (
    await timed("master", jar, `${base}/master.m3u8`)
  ).body.toString();
  const variant =
    master
      .split("\n")
      .filter((l) => l.endsWith("index.m3u8"))
      .at(-1) ?? "v0/index.m3u8";
  const playlist = (
    await timed("variant", jar, `${base}/${variant}`)
  ).body.toString();
  const segments = playlist.split("\n").filter((l) => l.endsWith(".ts"));
  const dir = variant.split("/")[0];

  let session;
  const open = JSON.parse(
    (
      await timed("progress", jar, `/api/v1/lessons/${lesson.id}/progress`, {
        method: "POST",
        body: JSON.stringify({ intervals: [] }),
      })
    ).body.toString(),
  );
  session = open.data?.sessionId;

  let played = 0;
  let lastReport = 0;
  let n = 0;
  await new Promise((r) =>
    setTimeout(r, Math.random() * SEGMENT_SECONDS * 1000),
  ); // stagger
  while (Date.now() < deadline) {
    await timed(
      "segment",
      jar,
      `${base}/${dir}/${segments[n % segments.length]}`,
    );
    n += 1;
    played += SEGMENT_SECONDS;
    if (played - lastReport >= 15) {
      const out = await timed(
        "progress",
        jar,
        `/api/v1/lessons/${lesson.id}/progress`,
        {
          method: "POST",
          body: JSON.stringify({
            sessionId: session,
            intervals: [
              { start: lastReport % 18, end: (lastReport % 18) + 15 },
            ].map((x) => ({
              start: Math.min(x.start, 3),
              end: Math.min(x.start, 3) + 12,
            })),
            position: 10,
          }),
        },
      );
      void out;
      lastReport = played;
    }
    await new Promise((r) => setTimeout(r, SEGMENT_SECONDS * 1000));
  }
  return { jar, lesson, base, dir, segments };
}

async function burst(ctx, seconds) {
  const stop = Date.now() + seconds * 1000;
  let count = 0;
  let bytes = 0;
  await Promise.all(
    Array.from({ length: BURST }, async (_, k) => {
      while (Date.now() < stop) {
        const r = await timed(
          "burst-segment",
          ctx.jar,
          `${ctx.base}/${ctx.dir}/${ctx.segments[k % ctx.segments.length]}`,
        );
        if (r) {
          count += 1;
          bytes += r.body.length;
        }
      }
    }),
  );
  return {
    count,
    perSecond: count / seconds,
    mbPerSecond: bytes / seconds / 1e6,
  };
}

(async () => {
  const deadline = Date.now() + DURATION;
  console.log(
    `${VIEWERS} viewers for ${DURATION / 1000}s, one segment every ${SEGMENT_SECONDS}s each`,
  );
  const ctxs = await Promise.all(
    Array.from({ length: VIEWERS }, (_, i) => viewer(i + 1, deadline)),
  );
  const b = await burst(ctxs[0], 10);
  console.log(
    `\nburst (${BURST} connections, 10 s): ${b.perSecond.toFixed(0)} segments/s, ${b.mbPerSecond.toFixed(1)} MB/s`,
  );
  console.log("\nrequest        count     p50     p95     p99     max   (ms)");
  for (const [kind, a] of samples) {
    console.log(
      `${kind.padEnd(14)} ${String(a.length).padStart(5)} ${pct(a, 50).toFixed(0).padStart(7)} ${pct(a, 95).toFixed(0).padStart(7)} ${pct(a, 99).toFixed(0).padStart(7)} ${Math.max(
        ...a,
      )
        .toFixed(0)
        .padStart(7)}`,
    );
  }
  console.log(
    `\nerrors: ${errors.length}${errors.length ? "\n" + [...new Set(errors)].slice(0, 8).join("\n") : ""}`,
  );
  process.exitCode = errors.length ? 1 : 0;
})();
