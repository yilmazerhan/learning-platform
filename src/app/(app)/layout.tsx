import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { getServerSessionContext } from "@/server/http/request-context";
import { loadAuthorizedUser, PERMISSIONS } from "@/modules/authorization";
import { getLogoInfo, getPlatformName } from "@/modules/branding";
import { getNotice } from "@/modules/privacy";
import type { SidebarNavItem } from "@/components/app/sidebar";
import { SidebarNav } from "@/components/app/sidebar";
import { ForcedPasswordChange } from "@/components/app/forced-password-change";
import { TopBar } from "@/components/app/top-bar";
import { Toaster } from "@/components/ui/toaster";

/**
 * The authenticated shell — UI_UX_SPEC.md §3. Navigation is role-aware:
 * each item's permission is resolved server-side (never trust the client
 * to decide what it may see) and only items the user is actually granted
 * are ever sent down. Items carry an `iconId` rather than the icon
 * component itself — a component reference is a function, and a Server
 * Component can't pass a function to a Client Component.
 */
const ADMIN_CATEGORIES = new Set([
  "users",
  "roles",
  "groups",
  "departments",
  "directory",
  "settings",
  "jobs",
  "audit",
]);
const ADMIN_PERMISSION_KEYS = PERMISSIONS.filter((p) =>
  ADMIN_CATEGORIES.has(p.category),
).map((p) => p.key);

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const sessionContext = await getServerSessionContext();
  if (!sessionContext) {
    redirect("/login");
  }
  const t = await getTranslations("shell");
  const { user } = sessionContext;
  // The notice must be acknowledged (again, when it is replaced) before the platform is used.
  if (!(await getNotice(user.id)).accepted) redirect("/consent");
  // The API refuses everything else until the password is replaced.
  if (user.mustChangePassword) {
    return (
      <>
        <ForcedPasswordChange />
        <Toaster />
      </>
    );
  }
  const [authz, platformName, logo] = await Promise.all([
    loadAuthorizedUser(user.id),
    getPlatformName(),
    getLogoInfo(),
  ]);

  const navItems: SidebarNavItem[] = [
    { label: t("nav.dashboard"), href: "/dashboard", iconId: "dashboard" },
    { label: t("nav.catalog"), href: "/catalog", iconId: "catalog" },
    {
      label: t("nav.certificates"),
      href: "/certificates",
      iconId: "certificates",
    },
    ...(authz.permissions.has("ENROLLMENT_ASSIGN")
      ? [
          {
            label: t("nav.assignments"),
            href: "/assignments",
            iconId: "assignments" as const,
          },
        ]
      : []),
    ...(authz.permissions.has("COURSE_VIEW")
      ? [
          {
            label: t("nav.courses"),
            href: "/courses",
            iconId: "courses" as const,
          },
        ]
      : []),
    {
      label: t("nav.notifications"),
      href: "/notifications",
      iconId: "notifications",
    },
    ...(authz.permissions.has("REPORT_VIEW")
      ? [
          {
            label: t("nav.reports"),
            href: "/reports",
            iconId: "reports" as const,
          },
        ]
      : []),
    ...(ADMIN_PERMISSION_KEYS.some((key) => authz.permissions.has(key))
      ? [{ label: t("nav.admin"), href: "/admin", iconId: "admin" as const }]
      : []),
  ];

  return (
    <div className="flex h-screen">
      <div className="hidden lg:block">
        <SidebarNav items={navItems} />
      </div>
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar
          navItems={navItems}
          displayName={user.displayName}
          email={user.email}
          authProvider={user.authProvider}
          brand={{ name: platformName, logoVersion: logo.version }}
        />
        <main className="app-main flex-1 overflow-y-auto p-6">{children}</main>
      </div>
      <Toaster />
    </div>
  );
}
