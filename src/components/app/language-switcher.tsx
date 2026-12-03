"use client";

import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { cn } from "@/lib/utils";
import { LOCALES, LOCALE_COOKIE, type Locale } from "@/i18n/config";

const YEAR_SECONDS = 60 * 60 * 24 * 365;

/** TR / EN toggle. The choice lives in a cookie and applies to the next render. */
export function LanguageSwitcher({ className }: { className?: string }) {
  const t = useTranslations("language");
  const current = useLocale();
  const router = useRouter();

  function choose(locale: Locale) {
    if (locale === current) return;
    const secure = window.location.protocol === "https:" ? "; Secure" : "";
    document.cookie = `${LOCALE_COOKIE}=${locale}; Path=/; Max-Age=${YEAR_SECONDS}; SameSite=Lax${secure}`;
    router.refresh();
  }

  return (
    <div
      role="group"
      aria-label={t("label")}
      className={cn("inline-flex rounded-md border p-0.5 text-xs", className)}
    >
      {LOCALES.map((locale) => (
        <button
          key={locale}
          type="button"
          lang={locale}
          aria-pressed={locale === current}
          aria-label={t(locale === "tr" ? "switchToTr" : "switchToEn")}
          title={t(locale)}
          onClick={() => choose(locale)}
          className={cn(
            "focus-visible:ring-ring rounded px-2 py-1 font-semibold focus-visible:ring-2 focus-visible:outline-none",
            locale === current
              ? "bg-primary text-primary-foreground"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {locale.toUpperCase()}
        </button>
      ))}
    </div>
  );
}
