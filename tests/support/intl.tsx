import type { ReactElement } from "react";
import { render } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { catalog } from "@/i18n/catalog.generated";
import type { Locale } from "@/i18n/config";

/** Renders a component that uses next-intl, in Turkish unless told otherwise. */
export function renderWithIntl(ui: ReactElement, locale: Locale = "tr") {
  return render(
    <NextIntlClientProvider
      locale={locale}
      messages={catalog[locale]}
      timeZone="Europe/Istanbul"
    >
      {ui}
    </NextIntlClientProvider>,
  );
}
