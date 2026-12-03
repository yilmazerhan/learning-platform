import { useTranslations } from "next-intl";

/**
 * Display labels for the seeded system roles and permissions, keyed by their
 * stable `key`. Custom roles (and any key without a message) fall back to the
 * text stored in the database.
 */
export function useRoleLabels() {
  const t = useTranslations("adminRoles");
  return {
    role: (key: string, fallback: string) =>
      t.has(`roleNames.${key}`) ? t(`roleNames.${key}`) : fallback,
    permission: (key: string, fallback: string) =>
      t.has(`permissionNames.${key}`) ? t(`permissionNames.${key}`) : fallback,
    category: (key: string) =>
      t.has(`categoryNames.${key}`) ? t(`categoryNames.${key}`) : key,
  };
}
