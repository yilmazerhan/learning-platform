import { enUS, tr } from "date-fns/locale";

/** date-fns locale object for an interface language. */
export function dateFnsLocale(locale: string) {
  return locale === "tr" ? tr : enUS;
}
