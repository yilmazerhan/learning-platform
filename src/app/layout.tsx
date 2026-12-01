import type { Metadata } from "next";
import { getPlatformName } from "@/modules/branding";
import "@fontsource/inter/400.css";
import "@fontsource/inter/500.css";
import "@fontsource/inter/600.css";
import "@fontsource/inter/700.css";
import "./globals.css";

export async function generateMetadata(): Promise<Metadata> {
  const name = await getPlatformName();
  return {
    title: { default: name, template: `%s — ${name}` },
    description: "Kurum içi eğitim platformu.",
  };
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="tr">
      <body className="font-sans antialiased">{children}</body>
    </html>
  );
}
