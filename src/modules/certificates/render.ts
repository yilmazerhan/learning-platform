/** Draws a certificate as a PDF. Turkish letters need an embedded font; DejaVu Sans ships in assets/fonts. */
import { readFile } from "node:fs/promises";
import path from "node:path";
import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, rgb, type PDFFont } from "pdf-lib";
import QRCode from "qrcode";

export interface CertificateContent {
  heading: string;
  body: string;
  recipientName: string;
  courseTitle: string;
  issuedAt: Date;
  number: string;
  verifyUrl: string;
  platformName: string;
  signerName: string;
  signerTitle: string;
  logoPng: Buffer | null;
  /** Sanitised one-page PDF drawn behind the text; replaces the built-in border. */
  backgroundPdf?: Buffer | null;
}

const FONT_DIR = path.join(process.cwd(), "assets", "fonts");

/** Greedy line breaking by measured width. */
export function wrap(
  text: string,
  font: PDFFont,
  size: number,
  maxWidth: number,
): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split("\n")) {
    let line = "";
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(next, size) <= maxWidth || !line) line = next;
      else {
        lines.push(line);
        line = word;
      }
    }
    lines.push(line);
  }
  return lines;
}

export function fillBody(
  template: string,
  v: { name: string; course: string },
): string {
  return template.replaceAll("{name}", v.name).replaceAll("{course}", v.course);
}

/**
 * Upper-cases the first letter of every word of a person's name, whatever case
 * the account was typed in ("ali veli" -> "Ali Veli"). Turkish rules apply
 * ("ismail" -> "İsmail", "ışık" -> "Işık"); the rest of each word is left as it is,
 * so "McDonald" and "DE LA CRUZ" are not damaged.
 */
export function capitalizeName(name: string): string {
  return name
    .trim()
    .replace(
      /(^|[\s\-'’.])(\p{L})/gu,
      (_m, sep: string, letter: string) => sep + letter.toLocaleUpperCase("tr"),
    );
}

export async function renderCertificate(
  input: CertificateContent,
): Promise<Buffer> {
  const c = { ...input, recipientName: capitalizeName(input.recipientName) };
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  doc.setTitle(`${c.heading} - ${c.number}`);
  doc.setProducer(c.platformName);
  const regular = await doc.embedFont(
    await readFile(path.join(FONT_DIR, "DejaVuSans.ttf")),
    { subset: true },
  );
  const bold = await doc.embedFont(
    await readFile(path.join(FONT_DIR, "DejaVuSans-Bold.ttf")),
    { subset: true },
  );

  let W = 842;
  let H = 595; // A4 landscape
  const background = c.backgroundPdf
    ? await PDFDocument.load(c.backgroundPdf)
    : null;
  if (background) {
    const size = background.getPage(0).getSize();
    W = size.width;
    H = size.height;
  }
  const page = doc.addPage([W, H]);
  const ink = rgb(0.12, 0.16, 0.24);
  const muted = rgb(0.4, 0.43, 0.5);
  if (background) {
    page.drawPage(await doc.embedPage(background.getPage(0)), {
      x: 0,
      y: 0,
      width: W,
      height: H,
    });
  } else {
    page.drawRectangle({
      x: 24,
      y: 24,
      width: W - 48,
      height: H - 48,
      borderColor: ink,
      borderWidth: 2,
    });
    page.drawRectangle({
      x: 32,
      y: 32,
      width: W - 64,
      height: H - 64,
      borderColor: muted,
      borderWidth: 0.5,
    });
  }

  const center = (
    text: string,
    y: number,
    font: PDFFont,
    size: number,
    color = ink,
  ) =>
    page.drawText(text, {
      x: (W - font.widthOfTextAtSize(text, size)) / 2,
      y,
      size,
      font,
      color,
    });

  if (background) {
    // The uploaded design carries the logo, the heading rule and two signature
    // lines (laid out on A4 landscape, 842 x 595 pt); the text goes into those
    // gaps. Positions scale with the page so other landscape sizes still fit.
    const sx = W / 842;
    const sy = H / 595;
    const k = Math.min(sx, sy);
    const fit = (text: string, font: PDFFont, size: number, maxWidth: number) =>
      Math.min(size, (size * maxWidth) / font.widthOfTextAtSize(text, size));
    const middle = (
      text: string,
      cx: number,
      y: number,
      font: PDFFont,
      size: number,
      maxWidth: number,
      color = ink,
    ) => {
      const fitted = fit(text, font, size, maxWidth);
      page.drawText(text, {
        x: cx - font.widthOfTextAtSize(text, fitted) / 2,
        y,
        size: fitted,
        font,
        color,
      });
    };

    const mid = W / 2;
    middle(c.heading, mid, 386 * sy, bold, 34 * k, 560 * sx);
    middle(c.recipientName, mid, 320 * sy, bold, 26 * k, 560 * sx);
    let y = 274 * sy;
    for (const line of wrap(
      fillBody(c.body, { name: c.recipientName, course: c.courseTitle }),
      regular,
      18 * k,
      620 * sx,
    )) {
      center(line, y, regular, 18 * k);
      y -= 26 * sy;
    }

    const date = new Intl.DateTimeFormat("tr-TR", {
      dateStyle: "long",
      timeZone: "Europe/Istanbul",
    }).format(c.issuedAt);
    const left = 193 * sx; // centre of the left signature line
    const right = 649 * sx; // centre of the right signature line
    const lineWidth = 170 * sx;
    middle(date, left, 99 * sy, bold, 12 * k, lineWidth);
    middle("Veriliş tarihi", left, 80 * sy, regular, 9 * k, lineWidth, muted);
    middle(
      `Sertifika no: ${c.number}`,
      left,
      66 * sy,
      regular,
      8 * k,
      lineWidth + 20 * sx,
      muted,
    );
    if (c.signerName) {
      middle(c.signerName, right, 80 * sy, bold, 11 * k, lineWidth);
      if (c.signerTitle)
        middle(c.signerTitle, right, 66 * sy, regular, 9 * k, lineWidth, muted);
    }

    const qrSize = 58 * k;
    const pad = 3 * k;
    page.drawRectangle({
      x: mid - qrSize / 2 - pad,
      y: 50 * sy - pad,
      width: qrSize + 2 * pad,
      height: qrSize + 2 * pad,
      color: rgb(1, 1, 1),
    });
    page.drawImage(
      await doc.embedPng(
        await QRCode.toBuffer(c.verifyUrl, { margin: 0, width: 240 }),
      ),
      { x: mid - qrSize / 2, y: 50 * sy, width: qrSize, height: qrSize },
    );
    return Buffer.from(await doc.save());
  }

  let top = H - 70;
  if (c.logoPng) {
    const img = await doc.embedPng(c.logoPng);
    const scale = Math.min(150 / img.width, 55 / img.height, 1);
    page.drawImage(img, {
      x: (W - img.width * scale) / 2,
      y: top - img.height * scale,
      width: img.width * scale,
      height: img.height * scale,
    });
    top -= img.height * scale + 18;
  }
  center(c.platformName, top - 6, regular, 12, muted);
  center(c.heading, top - 52, bold, 34);

  const body = wrap(
    fillBody(c.body, { name: c.recipientName, course: c.courseTitle }),
    regular,
    18,
    W - 200,
  );
  let y = top - 100;
  center(c.recipientName, y, bold, 26);
  y -= 40;
  for (const line of body) {
    center(line, y, regular, 18);
    y -= 26;
  }

  const date = new Intl.DateTimeFormat("tr-TR", {
    dateStyle: "long",
    timeZone: "Europe/Istanbul",
  }).format(c.issuedAt);
  page.drawText(`Veriliş tarihi: ${date}`, {
    x: 60,
    y: 88,
    size: 11,
    font: regular,
    color: ink,
  });
  page.drawText(`Sertifika no: ${c.number}`, {
    x: 60,
    y: 70,
    size: 11,
    font: bold,
    color: ink,
  });
  page.drawText(
    "Doğrulama için sağdaki QR kodu okutun veya numarayı sisteme girin.",
    { x: 60, y: 52, size: 8, font: regular, color: muted },
  );

  if (c.signerName) {
    const x = W / 2 - 90;
    page.drawLine({
      start: { x, y: 100 },
      end: { x: x + 180, y: 100 },
      thickness: 0.7,
      color: ink,
    });
    page.drawText(c.signerName, {
      x: x + 90 - bold.widthOfTextAtSize(c.signerName, 11) / 2,
      y: 84,
      size: 11,
      font: bold,
      color: ink,
    });
    if (c.signerTitle)
      page.drawText(c.signerTitle, {
        x: x + 90 - regular.widthOfTextAtSize(c.signerTitle, 9) / 2,
        y: 70,
        size: 9,
        font: regular,
        color: muted,
      });
  }

  const qr = await doc.embedPng(
    await QRCode.toBuffer(c.verifyUrl, { margin: 1, width: 240 }),
  );
  page.drawImage(qr, { x: W - 60 - 90, y: 50, width: 90, height: 90 });

  return Buffer.from(await doc.save());
}
