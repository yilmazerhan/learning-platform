/**
 * Display formats shared by the learner screens. Every helper still works
 * without a locale or translator (Turkish), so older callers keep working.
 */

type DurationKey = "durationHM" | "durationM" | "durationS";

/** The translator of the `format` namespace (`useTranslations("format")`). */
export type FormatTranslator = (
  key: DurationKey | `level.${string}`,
  values?: Record<string, string | number>,
) => string;

export function formatDate(iso: string | Date, locale = "tr"): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: "long" }).format(
    typeof iso === "string" ? new Date(iso) : iso,
  );
}

/** "1 sa 05 dk", "12 dk", "45 sn" (Turkish) or "1 h 05 min", "12 min", "45 s". */
export function formatDuration(totalSec: number, t?: FormatTranslator): string {
  const sec = Math.max(0, Math.round(totalSec));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const mm = String(m).padStart(2, "0");
  if (t) {
    if (h > 0) return t("durationHM", { h, m: mm });
    if (m > 0) return t("durationM", { m });
    return t("durationS", { s: sec });
  }
  if (h > 0) return `${h} sa ${mm} dk`;
  if (m > 0) return `${m} dk`;
  return `${sec} sn`;
}

export const LEVELS = ["BEGINNER", "INTERMEDIATE", "ADVANCED"] as const;

export const LEVEL_LABEL: Record<string, string> = {
  BEGINNER: "Başlangıç",
  INTERMEDIATE: "Orta",
  ADVANCED: "İleri",
};

/** Level name in the interface language; falls back to the Turkish label. */
export function levelLabel(level: string, t?: FormatTranslator): string {
  if (t && level in LEVEL_LABEL) return t(`level.${level}`);
  return LEVEL_LABEL[level] ?? level;
}
