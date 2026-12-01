import type { Metadata } from "next";
import { getAuthMethods } from "@/modules/auth/methods";
import { getLogoInfo, getPlatformName } from "@/modules/branding";
import { Brand } from "@/components/app/brand";
import { LoginForm } from "./login-form";

/** The name and logo come from the database and change at runtime; never prerender. */
export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return { title: `Giriş — ${await getPlatformName()}` };
}

export default async function LoginPage() {
  const [name, logo, methods] = await Promise.all([
    getPlatformName(),
    getLogoInfo(),
    getAuthMethods(),
  ]);
  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <div className="w-full max-w-sm space-y-6">
        <div className="flex flex-col items-center gap-2 text-center">
          {/* The page's level-one heading is always the platform name; with a logo it is the logo's alt text. */}
          <h1 className="text-2xl font-semibold">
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
            Devam etmek için giriş yapın
          </p>
        </div>
        <LoginForm
          passwordEnabled={methods.local || methods.ldap}
          samlEnabled={methods.saml}
        />
      </div>
    </main>
  );
}
