/** Turkish display formats shared by the learner screens. */

const DATE = new Intl.DateTimeFormat("tr-TR", { dateStyle: "long" });

export function formatDate(iso: string | Date): string {
  return DATE.format(typeof iso === "string" ? new Date(iso) : iso);
}

/** "1 sa 05 dk", "12 dk", "45 sn" */
export function formatDuration(totalSec: number): string {
  const sec = Math.max(0, Math.round(totalSec));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (h > 0) return `${h} sa ${String(m).padStart(2, "0")} dk`;
  if (m > 0) return `${m} dk`;
  return `${sec} sn`;
}

export const LEVEL_LABEL: Record<string, string> = {
  BEGINNER: "Başlangıç",
  INTERMEDIATE: "Orta",
  ADVANCED: "İleri",
};
