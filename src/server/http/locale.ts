import { cookies } from "next/headers";
import {
  DEFAULT_LOCALE,
  isLocale,
  LOCALE_COOKIE,
  type Locale,
} from "@/i18n/config";
import { localizeServerMessage } from "@/i18n/server-localize";

/** The interface language of the current request (the `lms_locale` cookie); Turkish outside a request or without one. */
export async function getRequestLocale(): Promise<Locale> {
  try {
    const stored = (await cookies()).get(LOCALE_COOKIE)?.value;
    return isLocale(stored) ? stored : DEFAULT_LOCALE;
  } catch {
    return DEFAULT_LOCALE;
  }
}

/** For texts returned inside a success payload (e.g. a connection-test result) that the UI prints verbatim. */
export async function localizeForRequest(text: string): Promise<string> {
  return localizeServerMessage(text, await getRequestLocale());
}
