import type { Metadata } from "next";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getTranslations } from "next-intl/server";
import { getFaviconInfo, getPlatformName } from "@/modules/branding";
import "@fontsource-variable/roboto";
import "@fontsource-variable/roboto-condensed";
import "@fontsource-variable/roboto-mono";
import "./globals.css";

// The platform name comes from the database and can be renamed at runtime,
// so no page may be prerendered with it at build time (the DB may not even
// be migrated yet when `next build` runs on a fresh install).
export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const [name, favicon] = await Promise.all([
    getPlatformName(),
    getFaviconInfo(),
  ]);
  return {
    title: { default: name, template: `%s — ${name}` },
    icons: {
      icon: favicon.present
        ? `/favicon.ico?v=${favicon.version}`
        : "/favicon.ico",
    },
    description: (await getTranslations("meta"))("description"),
  };
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang={await getLocale()}>
      <body className="font-sans antialiased">
        <NextIntlClientProvider>{children}</NextIntlClientProvider>
      </body>
    </html>
  );
}
