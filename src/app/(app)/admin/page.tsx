import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { notFound, redirect } from "next/navigation";
import { getServerSessionContext } from "@/server/http/request-context";
import {
  loadAuthorizedUser,
  serializeGrants,
  PERMISSIONS,
} from "@/modules/authorization";
import { PageHeader } from "@/components/app/page-header";
import { AdminShell } from "./admin-shell";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("adminShell");
  return { title: t("title") };
}

/**
 * Same filter `(app)/layout.tsx` uses to decide whether "Administration"
 * appears in the sidebar at all — duplicated here (not exported from the
 * layout) because this is also the server-side gate on the route itself.
 * CLAUDE.md's hard constraint #6: "Authorization is server-side. Hiding a
 * button is not a security control." — the layout only ever hid the nav
 * item; a visitor without any administration permission who requested
 * `/admin` directly still reached this page. `notFound()` matches the
 * pattern other protected routes use for an authorization
 * failure — a plain 404 rather than a 403, so the route doesn't confirm
 * to an unauthorized visitor that it exists.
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

export default async function AdminPage() {
  const sessionContext = await getServerSessionContext();
  if (!sessionContext) redirect("/login");

  const authz = await loadAuthorizedUser(sessionContext.user.id);
  if (!ADMIN_PERMISSION_KEYS.some((key) => authz.permissions.has(key))) {
    notFound();
  }

  const grants = serializeGrants(authz);
  const t = await getTranslations("adminShell");

  return (
    <div>
      <PageHeader title={t("title")} breadcrumbs={[{ label: t("title") }]} />
      <AdminShell grants={grants} />
    </div>
  );
}
