import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { getAuthMethods } from "@/modules/auth/methods";
import { getLogoInfo, getPlatformName } from "@/modules/branding";
import { Brand } from "@/components/app/brand";
import { LanguageSwitcher } from "@/components/app/language-switcher";
import { LoginForm } from "./login-form";

/** The name and logo come from the database and change at runtime; never prerender. */
export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("auth");
  const name = await getPlatformName();
  return { title: t("loginTitle", { name }) };
}

export default async function LoginPage() {
  const t = await getTranslations("auth");
  const [name, logo, methods] = await Promise.all([
    getPlatformName(),
    getLogoInfo(),
    getAuthMethods(),
  ]);
  return (
    <main className="relative grid min-h-screen lg:grid-cols-[1.1fr_1fr]">
      <aside
        aria-hidden
        className="bg-ink relative hidden overflow-hidden lg:block"
      >
        {/* Geometric field: a blue quarter-circle, a yellow disc, a grid of crosses. */}
        <div className="absolute -bottom-40 -left-40 size-[34rem] rounded-full bg-[#2A63F6]" />
        <div className="absolute top-24 right-20 size-44 rounded-full bg-[#E7E84E] [--r:0deg] motion-safe:animate-[float_7s_ease-in-out_infinite]" />
        <div className="absolute top-1/2 left-16 h-40 w-40 rotate-12 border-4 border-[#E7E84E] [--r:12deg] motion-safe:animate-[float_9s_ease-in-out_infinite]" />
        <div className="absolute inset-0 opacity-30 [background:radial-gradient(#fff_1px,transparent_1.3px)_0_0/26px_26px]" />
        <div className="stagger relative flex h-full flex-col justify-end gap-3 p-14 text-white">
          <p className="font-display text-6xl leading-[0.95] font-extrabold">
            {t("taglineLearn")}
          </p>
          <p className="font-display text-6xl leading-[0.95] font-extrabold text-[#E7E84E]">
            {t("taglineTest")}
          </p>
          <p className="font-display text-6xl leading-[0.95] font-extrabold">
            {t("taglineCertify")}
          </p>
        </div>
      </aside>
      <LanguageSwitcher className="absolute top-4 right-4 z-10" />
      <div className="flex items-center justify-center p-6">
        <div className="stagger w-full max-w-sm space-y-6">
          <div className="flex flex-col items-center gap-2 text-center lg:items-start lg:text-left">
            {/* The page's level-one heading is always the platform name; with a logo it is the logo's alt text. */}
            <h1 className="font-display text-4xl font-extrabold tracking-tight">
              {logo.present ? (
                <Brand
                  name={name}
                  logoVersion={logo.version}
                  className="h-16 max-w-56 object-contain"
                />
              ) : (
                name
              )}
            </h1>
            <p className="text-muted-foreground text-sm">
              {t("loginSubtitle")}
            </p>
          </div>
          <div className="bg-card rounded-lg border p-6 shadow-[6px_6px_0_0_var(--ink)] dark:shadow-[6px_6px_0_0_var(--blue)]">
            <LoginForm
              passwordEnabled={methods.local || methods.ldap}
              samlEnabled={methods.saml}
            />
          </div>
        </div>
      </div>
    </main>
  );
}
