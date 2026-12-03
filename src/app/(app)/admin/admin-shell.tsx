"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { UsersSection } from "./sections/users-section";
import { RolesSection } from "./sections/roles-section";
import { GroupsSection } from "./sections/groups-section";
import { DepartmentsSection } from "./sections/departments-section";
import { CategoriesSection } from "./sections/categories-section";
import { SettingsSection } from "./sections/settings-section";
import { DirectorySection } from "./sections/directory-section";
import { EmailTemplatesSection } from "./sections/email-templates-section";
import { NotificationsSection } from "./sections/notifications-section";
import { JobsSection } from "./sections/jobs-section";
import { SystemSection } from "./sections/system-section";
import { AuditLogsSection } from "./sections/audit-logs-section";

/**
 * The permission keys this shell actually reads. Kept as a plain interface
 * (not the server-only `PermissionKey` union from `@/modules/authorization`,
 * which pulls in `@/server/db`) so this "use client" file never imports
 * server-only code: the page renders only the sections and actions the
 * server-computed grant set allows.
 */
export interface AdminGrants {
  USER_VIEW: boolean;
  USER_EDIT: boolean;
  ROLE_VIEW: boolean;
  ROLE_EDIT: boolean;
  GROUP_VIEW: boolean;
  GROUP_EDIT: boolean;
  DEPARTMENT_VIEW: boolean;
  DEPARTMENT_EDIT: boolean;
  COURSE_MANAGE_ALL: boolean;
  DIRECTORY_VIEW: boolean;
  DIRECTORY_EDIT: boolean;
  SETTINGS_VIEW: boolean;
  SETTINGS_EDIT: boolean;
  JOB_VIEW: boolean;
  JOB_EDIT: boolean;
  AUDIT_VIEW: boolean;
}

interface SectionDef {
  value: string;
  label: string;
  visible: boolean;
  render: () => React.ReactNode;
}

export function AdminShell({ grants }: { grants: AdminGrants }) {
  const t = useTranslations("adminShell");
  const sections: SectionDef[] = [
    {
      value: "users",
      label: t("tabs.users"),
      visible: grants.USER_VIEW,
      render: () => <UsersSection canManage={grants.USER_EDIT} />,
    },
    {
      value: "roles",
      label: t("tabs.roles"),
      visible: grants.ROLE_VIEW,
      render: () => <RolesSection />,
    },
    {
      value: "groups",
      label: t("tabs.groups"),
      visible: grants.GROUP_VIEW,
      render: () => <GroupsSection canEditRoles={grants.ROLE_EDIT} />,
    },
    {
      value: "categories",
      label: t("tabs.categories"),
      visible: grants.COURSE_MANAGE_ALL,
      render: () => <CategoriesSection />,
    },
    {
      value: "departments",
      label: t("tabs.departments"),
      visible: grants.DEPARTMENT_VIEW,
      render: () => <DepartmentsSection />,
    },
    {
      value: "directory",
      label: t("tabs.directory"),
      visible: grants.DIRECTORY_VIEW,
      render: () => <DirectorySection canEdit={grants.DIRECTORY_EDIT} />,
    },
    {
      value: "settings",
      label: t("tabs.settings"),
      visible: grants.SETTINGS_VIEW,
      render: () => <SettingsSection canEdit={grants.SETTINGS_EDIT} />,
    },
    {
      value: "email-templates",
      label: t("tabs.emailTemplates"),
      visible: grants.SETTINGS_EDIT,
      render: () => <EmailTemplatesSection />,
    },
    {
      value: "notifications",
      label: t("tabs.notifications"),
      visible: grants.SETTINGS_VIEW,
      render: () => <NotificationsSection />,
    },
    {
      value: "system",
      label: t("tabs.system"),
      visible: grants.SETTINGS_VIEW,
      render: () => <SystemSection />,
    },
    {
      value: "jobs",
      label: t("tabs.jobs"),
      visible: grants.JOB_VIEW,
      render: () => <JobsSection />,
    },
    {
      value: "audit-logs",
      label: t("tabs.auditLogs"),
      visible: grants.AUDIT_VIEW,
      render: () => <AuditLogsSection />,
    },
  ];

  const visibleSections = sections.filter((s) => s.visible);
  const [active, setActive] = useState(visibleSections[0]?.value ?? "");

  if (visibleSections.length === 0) {
    return <p className="text-muted-foreground text-sm">{t("noAccess")}</p>;
  }

  return (
    <Tabs value={active} onValueChange={setActive}>
      <div className="flex flex-col gap-6 lg:flex-row">
        <TabsList className="h-auto w-full flex-row flex-wrap justify-start gap-1 bg-transparent p-0 lg:w-56 lg:flex-none lg:flex-col lg:items-stretch">
          {visibleSections.map((s) => (
            <TabsTrigger
              key={s.value}
              value={s.value}
              className="data-[state=active]:bg-muted w-full justify-start"
            >
              {s.label}
            </TabsTrigger>
          ))}
        </TabsList>
        <div className="min-w-0 flex-1">
          {visibleSections.map((s) => (
            <TabsContent key={s.value} value={s.value} className="mt-0">
              {s.render()}
            </TabsContent>
          ))}
        </div>
      </div>
    </Tabs>
  );
}
