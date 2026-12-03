/** Interface languages. Turkish is the default; the choice is kept in a cookie. */
export const LOCALES = ["tr", "en"] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "tr";
export const LOCALE_COOKIE = "lms_locale";

export function isLocale(value: string | undefined | null): value is Locale {
  return LOCALES.some((l) => l === value);
}
