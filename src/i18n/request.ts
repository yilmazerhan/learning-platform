import { cookies } from "next/headers";
import { getRequestConfig } from "next-intl/server";
import { config } from "@/server/config";
import { catalog } from "./catalog.generated";
import { DEFAULT_LOCALE, isLocale, LOCALE_COOKIE } from "./config";

export default getRequestConfig(async () => {
  const stored = (await cookies()).get(LOCALE_COOKIE)?.value;
  const locale = isLocale(stored) ? stored : DEFAULT_LOCALE;
  return {
    locale,
    messages: catalog[locale],
    timeZone: config.APP_TIMEZONE,
  };
});
