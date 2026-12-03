/**
 * Sign-in CAPTCHA — a locally drawn, single-use text challenge that is asked
 * for after repeated failed sign-ins. No external service: the glyphs come
 * from the bundled DejaVu font and are rasterised by sharp. Only a keyed
 * hash of the answer is stored, and a challenge is consumed by the first
 * attempt to answer it, right or wrong.
 */
import {
  createHmac,
  randomInt,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import fontkit from "@pdf-lib/fontkit";
import sharp from "sharp";
import { prisma } from "@/server/db";
import { config } from "@/server/config";

/** No I, O, 0 or 1: they are easy to mix up. */
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const LENGTH = 5;
const TTL_MS = 5 * 60_000;
const WIDTH = 220;
const HEIGHT = 70;

type Font = ReturnType<typeof fontkit.create>;
let fontPromise: Promise<Font> | undefined;
function loadFont(): Promise<Font> {
  fontPromise ??= readFile(
    path.join(process.cwd(), "assets", "fonts", "DejaVuSans-Bold.ttf"),
  ).then((bytes) => {
    const font = fontkit.create(bytes);
    if (!("layout" in font)) throw new Error("Unexpected font collection.");
    return font;
  });
  return fontPromise;
}

function randomUnit(): number {
  return randomInt(0, 10_000) / 10_000;
}

function hashAnswer(id: string, answer: string): string {
  return createHmac("sha256", config.SESSION_SECRET)
    .update(`login-captcha:${id}:${answer.trim().toUpperCase()}`)
    .digest("hex");
}

async function drawImage(text: string): Promise<string> {
  const font = await loadFont();
  const size = 40;
  const scale = size / font.unitsPerEm;
  const step = (WIDTH - 30) / text.length;
  const glyphs = [...text].map((char, index) => {
    const glyph = font.layout(char).glyphs[0];
    const x = 15 + index * step + (step - glyph.advanceWidth * scale) / 2;
    const y = HEIGHT / 2 + size * 0.36 + (randomUnit() - 0.5) * 12;
    const rotate = (randomUnit() - 0.5) * 40;
    const hue = randomInt(0, 360);
    return `<g transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${rotate.toFixed(1)}) scale(${scale.toFixed(5)} ${(-scale).toFixed(5)})" fill="hsl(${hue} 60% 28%)"><path d="${glyph.path.toSVG()}"/></g>`;
  });
  const noise = Array.from({ length: 6 }, () => {
    const hue = randomInt(0, 360);
    const points = [0, 1, 2, 3].map(
      () =>
        `${(randomUnit() * WIDTH).toFixed(0)} ${(randomUnit() * HEIGHT).toFixed(0)}`,
    );
    return `<path d="M${points[0]} C${points[1]} ${points[2]} ${points[3]}" stroke="hsl(${hue} 50% 45%)" stroke-width="1.6" fill="none"/>`;
  });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}"><rect width="100%" height="100%" fill="#f4f4f5"/>${glyphs.join("")}${noise.join("")}</svg>`;
  const png = await sharp(Buffer.from(svg)).png().toBuffer();
  return `data:image/png;base64,${png.toString("base64")}`;
}

export interface CaptchaChallenge {
  id: string;
  /** A `data:image/png` URL. */
  image: string;
}

export async function createCaptcha(): Promise<CaptchaChallenge> {
  const text = Array.from(
    { length: LENGTH },
    () => ALPHABET[randomInt(0, ALPHABET.length)],
  ).join("");
  const id = randomUUID();
  await prisma.loginCaptcha.create({
    data: {
      id,
      answerHash: hashAnswer(id, text),
      expiresAt: new Date(Date.now() + TTL_MS),
    },
  });
  return { id, image: await drawImage(text) };
}

/**
 * True only when the challenge exists, has not expired and the answer
 * matches. The challenge is deleted first, in one statement, so two parallel
 * attempts cannot both use it and a wrong answer burns it.
 */
export async function consumeCaptcha(
  id: string | undefined,
  answer: string | undefined,
): Promise<boolean> {
  if (!id || !answer) return false;
  const rows = await prisma.$queryRaw<Array<{ answerHash: string }>>`
    DELETE FROM "LoginCaptcha"
    WHERE id = ${id}::uuid AND "expiresAt" > now()
    RETURNING "answerHash"`;
  if (rows.length === 0) return false;
  const expected = Buffer.from(rows[0].answerHash, "hex");
  const given = Buffer.from(hashAnswer(id, answer), "hex");
  return expected.length === given.length && timingSafeEqual(expected, given);
}

export async function cleanupCaptchas(now = new Date()): Promise<number> {
  const { count } = await prisma.loginCaptcha.deleteMany({
    where: { expiresAt: { lt: now } },
  });
  return count;
}

/**
 * Whether signing in as `identifier` must come with a CAPTCHA: the account
 * name has failed `LOGIN_CAPTCHA_AFTER_FAILURES` times in a row (a success
 * resets the run) within the rate-limit window. Keyed on what was typed, not
 * on the account, so it behaves the same for names that do not exist.
 */
export async function captchaRequiredFor(
  identifier: string,
  excludeAttemptId?: bigint,
): Promise<boolean> {
  const threshold = config.LOGIN_CAPTCHA_AFTER_FAILURES;
  if (threshold === 0) return false;
  const email = identifier.trim().toLowerCase();
  const windowStart = new Date(
    Date.now() - config.RATE_LIMIT_AUTH_WINDOW_MINUTES * 60_000,
  );
  const lastSuccess = await prisma.loginAttempt.findFirst({
    where: { email, successful: true, createdAt: { gte: windowStart } },
    orderBy: { id: "desc" },
    select: { id: true },
  });
  const failures = await prisma.loginAttempt.count({
    where: {
      email,
      successful: false,
      createdAt: { gte: windowStart },
      AND: [
        ...(lastSuccess ? [{ id: { gt: lastSuccess.id } }] : []),
        ...(excludeAttemptId ? [{ id: { not: excludeAttemptId } }] : []),
      ],
    },
  });
  return failures >= threshold;
}
