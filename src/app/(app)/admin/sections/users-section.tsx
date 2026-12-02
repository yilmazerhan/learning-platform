"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import type { ColumnDef } from "@tanstack/react-table";
import { formatDistanceToNow } from "date-fns";
import { KeyRound, Users as UsersIcon } from "lucide-react";
import { DataTable } from "@/components/app/data-table";
import { SearchInput } from "@/components/app/search-input";
import { EmptyState } from "@/components/app/empty-state";
import { ErrorState } from "@/components/app/error-state";
import { ConfirmationDialog } from "@/components/app/confirmation-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { dateFnsLocale } from "@/i18n/date-fns";
import { useToast } from "@/hooks/use-toast";
import {
  ApiError,
  CSRF_COOKIE_NAME,
  deleteJson,
  getJson,
  patchJson,
  postJson,
} from "@/lib/api-client";
import { useRoleLabels } from "../role-labels";

type UserStatus = "ACTIVE" | "DISABLED" | "LOCKED" | "PENDING";

interface UserRow {
  id: string;
  email: string;
  displayName: string;
  jobTitle: string | null;
  departmentId: string | null;
  departmentName: string | null;
  status: UserStatus;
  authProvider: "LOCAL" | "LDAP" | "SAML";
  source: "LOCAL" | "DIRECTORY";
  username: string | null;
  roleKeys: string[];
  groups: { id: string; name: string }[];
  lastLoginAt: string | null;
}

interface DepartmentOption {
  id: string;
  name: string;
}

interface RoleOption {
  key: string;
  name: string;
}

interface SessionRow {
  id: string;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  ipAddress: string | null;
  userAgent: string | null;
  authProvider: string;
}

const STATUS_VARIANT: Record<
  UserStatus,
  "secondary" | "destructive" | "warning" | "success"
> = {
  ACTIVE: "success",
  DISABLED: "secondary",
  LOCKED: "destructive",
  PENDING: "warning",
};

interface ValidationMessages {
  required: string;
  invalidEmail: string;
}

function makeCreateUserFormSchema(m: ValidationMessages) {
  return z.object({
    email: z.string().email(m.invalidEmail),
    displayName: z.string().min(1, m.required),
    firstName: z.string().min(1, m.required),
    lastName: z.string().min(1, m.required),
    jobTitle: z.string().optional(),
    departmentId: z.string().optional(),
  });
}
type CreateUserFormValues = z.infer<
  ReturnType<typeof makeCreateUserFormSchema>
>;

function makeEditUserFormSchema(m: ValidationMessages) {
  return z.object({
    email: z.string().email(m.invalidEmail),
    displayName: z.string().min(1, m.required),
    jobTitle: z.string().optional(),
    departmentId: z.string().optional(),
  });
}
type EditUserFormValues = z.infer<ReturnType<typeof makeEditUserFormSchema>>;

export function UsersSection({ canManage }: { canManage: boolean }) {
  const t = useTranslations("adminUsers");
  const tc = useTranslations("common");
  const tdt = useTranslations("dataTable");
  const dateLocale = dateFnsLocale(useLocale());
  const roleLabels = useRoleLabels();
  const { toast } = useToast();
  const validation = useMemo(
    () => ({
      required: t("validation.required"),
      invalidEmail: t("validation.invalidEmail"),
    }),
    [t],
  );
  const [users, setUsers] = useState<UserRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [departments, setDepartments] = useState<DepartmentOption[]>([]);
  const [roles, setRoles] = useState<RoleOption[]>([]);

  const [createOpen, setCreateOpen] = useState(false);
  const [selectedRoleKeys, setSelectedRoleKeys] = useState<Set<string>>(
    new Set(),
  );

  const [detailUser, setDetailUser] = useState<UserRow | null>(null);
  const [sessions, setSessions] = useState<SessionRow[] | null>(null);
  const [addRoleKey, setAddRoleKey] = useState("");

  const [enableTarget, setEnableTarget] = useState<{
    user: UserRow;
    enable: boolean;
  } | null>(null);
  const [revokeSessionsTarget, setRevokeSessionsTarget] =
    useState<UserRow | null>(null);
  const [resetPasswordTarget, setResetPasswordTarget] =
    useState<UserRow | null>(null);
  const [newPassword, setNewPassword] = useState("");
  const [isBusy, setIsBusy] = useState(false);

  const [query, setQuery] = useState("");

  async function load(q = query) {
    setError(null);
    try {
      const params = new URLSearchParams({ pageSize: "500" });
      if (q.trim()) params.set("q", q.trim());
      const data = await getJson<UserRow[]>(`/api/v1/users?${params}`);
      setUsers(data);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : tc("genericError"));
    }
  }

  // Search runs on the server so it covers every user, not only the page that was loaded.
  const firstSearch = useRef(true);
  useEffect(() => {
    if (firstSearch.current) {
      firstSearch.current = false;
      return;
    }
    const timer = setTimeout(() => void load(query), 300);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new query should reload.
  }, [query]);

  useEffect(() => {
    load();
    getJson<DepartmentOption[]>("/api/v1/departments")
      .then(setDepartments)
      .catch(() => setDepartments([]));
    getJson<RoleOption[]>("/api/v1/admin/roles")
      .then(setRoles)
      .catch(() => setRoles([]));
  }, []);

  useEffect(() => {
    if (!detailUser) {
      setSessions(null);
      return;
    }
    getJson<SessionRow[]>(`/api/v1/users/${detailUser.id}/sessions`)
      .then(setSessions)
      .catch(() => setSessions(null));
  }, [detailUser]);

  function refreshDetailUser(updated: UserRow) {
    setUsers((prev) =>
      prev ? prev.map((u) => (u.id === updated.id ? updated : u)) : prev,
    );
    setDetailUser(updated);
  }

  const createForm = useForm<CreateUserFormValues>({
    resolver: zodResolver(makeCreateUserFormSchema(validation)),
  });

  async function onCreateSubmit(values: CreateUserFormValues) {
    try {
      await postJson(
        "/api/v1/users",
        {
          email: values.email,
          displayName: values.displayName,
          firstName: values.firstName,
          lastName: values.lastName,
          jobTitle: values.jobTitle || undefined,
          departmentId: values.departmentId || null,
          roleKeys: Array.from(selectedRoleKeys),
        },
        { csrfCookieName: CSRF_COOKIE_NAME },
      );
      toast({ title: t("toast.created") });
      setCreateOpen(false);
      createForm.reset();
      setSelectedRoleKeys(new Set());
      await load();
    } catch (err) {
      toast({
        title: err instanceof ApiError ? err.message : t("toast.createFailed"),
        variant: "destructive",
      });
    }
  }

  const editForm = useForm<EditUserFormValues>({
    resolver: zodResolver(makeEditUserFormSchema(validation)),
  });

  useEffect(() => {
    if (detailUser) {
      editForm.reset({
        email: detailUser.email,
        displayName: detailUser.displayName,
        jobTitle: detailUser.jobTitle ?? "",
        departmentId: detailUser.departmentId ?? "",
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- editForm identity is stable.
  }, [detailUser]);

  async function onEditSubmit(values: EditUserFormValues) {
    if (!detailUser) return;
    try {
      const updated = await patchJson<UserRow>(
        `/api/v1/users/${detailUser.id}`,
        {
          ...(detailUser.authProvider === "LOCAL" && {
            email: values.email,
          }),
          displayName: values.displayName,
          jobTitle: values.jobTitle || null,
          departmentId: values.departmentId || null,
        },
        { csrfCookieName: CSRF_COOKIE_NAME },
      );
      toast({ title: t("toast.updated") });
      refreshDetailUser(updated);
    } catch (err) {
      toast({
        title: err instanceof ApiError ? err.message : t("toast.updateFailed"),
        variant: "destructive",
      });
    }
  }

  async function handleSetEnabled() {
    if (!enableTarget) return;
    setIsBusy(true);
    try {
      const updated = await postJson<UserRow>(
        `/api/v1/users/${enableTarget.user.id}/${enableTarget.enable ? "enable" : "disable"}`,
        {},
        { csrfCookieName: CSRF_COOKIE_NAME },
      );
      toast({
        title: enableTarget.enable ? t("toast.enabled") : t("toast.disabled"),
      });
      refreshDetailUser(updated);
      setEnableTarget(null);
    } catch (err) {
      toast({
        title: err instanceof ApiError ? err.message : tc("genericError"),
        variant: "destructive",
      });
    } finally {
      setIsBusy(false);
    }
  }

  async function handleAddRole() {
    if (!detailUser || !addRoleKey) return;
    try {
      const updated = await postJson<UserRow>(
        `/api/v1/users/${detailUser.id}/roles`,
        { roleKey: addRoleKey },
        { csrfCookieName: CSRF_COOKIE_NAME },
      );
      toast({ title: t("toast.roleAssigned") });
      refreshDetailUser(updated);
      setAddRoleKey("");
    } catch (err) {
      toast({
        title:
          err instanceof ApiError ? err.message : t("toast.roleAssignFailed"),
        variant: "destructive",
      });
    }
  }

  async function handleRemoveRole(roleKey: string) {
    if (!detailUser) return;
    try {
      await deleteJson(`/api/v1/users/${detailUser.id}/roles/${roleKey}`, {
        csrfCookieName: CSRF_COOKIE_NAME,
      });
      toast({ title: t("toast.roleRemoved") });
      refreshDetailUser({
        ...detailUser,
        roleKeys: detailUser.roleKeys.filter((k) => k !== roleKey),
      });
    } catch (err) {
      toast({
        title:
          err instanceof ApiError ? err.message : t("toast.roleRemoveFailed"),
        variant: "destructive",
      });
    }
  }

  async function handleRevokeSessions() {
    if (!revokeSessionsTarget) return;
    setIsBusy(true);
    try {
      await deleteJson(`/api/v1/users/${revokeSessionsTarget.id}/sessions`, {
        csrfCookieName: CSRF_COOKIE_NAME,
      });
      toast({ title: t("toast.sessionsRevoked") });
      if (detailUser?.id === revokeSessionsTarget.id) setSessions([]);
      setRevokeSessionsTarget(null);
    } catch (err) {
      toast({
        title: err instanceof ApiError ? err.message : tc("genericError"),
        variant: "destructive",
      });
    } finally {
      setIsBusy(false);
    }
  }

  async function handleResetPassword() {
    if (!resetPasswordTarget || !newPassword) return;
    setIsBusy(true);
    try {
      await postJson(
        `/api/v1/users/${resetPasswordTarget.id}/password-reset`,
        { newPassword },
        { csrfCookieName: CSRF_COOKIE_NAME },
      );
      toast({ title: t("toast.passwordReset") });
      setResetPasswordTarget(null);
      setNewPassword("");
    } catch (err) {
      toast({
        title:
          err instanceof ApiError
            ? err.message
            : t("toast.passwordResetFailed"),
        variant: "destructive",
      });
    } finally {
      setIsBusy(false);
    }
  }

  const columns: ColumnDef<UserRow>[] = [
    {
      accessorKey: "displayName",
      header: tc("name"),
      cell: ({ row }) => (
        <button
          type="button"
          className="font-medium hover:underline"
          onClick={() => setDetailUser(row.original)}
        >
          {row.original.displayName}
        </button>
      ),
    },
    { accessorKey: "email", header: tc("email") },
    {
      accessorKey: "departmentName",
      header: t("columns.department"),
      cell: ({ row }) => row.original.departmentName ?? "—",
    },
    {
      accessorKey: "status",
      header: tc("status"),
      cell: ({ row }) => (
        <Badge variant={STATUS_VARIANT[row.original.status]}>
          {t(`status.${row.original.status}`)}
        </Badge>
      ),
    },
    {
      accessorKey: "roleKeys",
      header: t("columns.roles"),
      cell: ({ row }) => (
        <div className="flex flex-wrap gap-1">
          {row.original.roleKeys.length === 0
            ? "—"
            : row.original.roleKeys.map((key) => (
                <Badge key={key} variant="outline">
                  {roleLabels.role(key, key)}
                </Badge>
              ))}
        </div>
      ),
    },
    {
      id: "groups",
      header: t("columns.groups"),
      cell: ({ row }) => {
        const groups = row.original.groups;
        if (groups.length === 0) return t("groups.none");
        return (
          <div className="flex flex-wrap gap-1">
            {groups.slice(0, 3).map((g) => (
              <Badge key={g.id} variant="secondary">
                {g.name}
              </Badge>
            ))}
            {groups.length > 3 && (
              <span
                className="text-muted-foreground text-xs"
                title={groups.map((g) => g.name).join(", ")}
              >
                {t("groups.more", { count: groups.length - 3 })}
              </span>
            )}
          </div>
        );
      },
    },
    {
      accessorKey: "source",
      header: t("columns.source"),
      cell: ({ row }) =>
        row.original.source === "DIRECTORY"
          ? row.original.username
            ? t("source.directoryWithUsername", {
                username: row.original.username,
              })
            : t("source.DIRECTORY")
          : t("source.LOCAL"),
    },
    {
      id: "manage",
      header: tc("actions"),
      cell: ({ row }) => (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setDetailUser(row.original)}
        >
          {t("manage")}
        </Button>
      ),
    },
  ];

  if (error) return <ErrorState message={error} onRetry={load} />;
  if (!users)
    return <p className="text-muted-foreground text-sm">{tc("loading")}</p>;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">{t("title")}</h2>
        {canManage && (
          <Button
            onClick={() => {
              createForm.reset();
              setSelectedRoleKeys(new Set());
              setCreateOpen(true);
            }}
          >
            {t("newUser")}
          </Button>
        )}
      </div>

      <SearchInput
        value={query}
        onChange={setQuery}
        placeholder={t("searchPlaceholder")}
        label={t("searchLabel")}
      />

      {users.length === 0 && !query.trim() ? (
        <EmptyState icon={UsersIcon} title={t("empty")} />
      ) : (
        <DataTable
          columns={columns}
          data={users}
          emptyMessage={
            query.trim()
              ? tdt("noMatch", { query: query.trim() })
              : t("emptyTable")
          }
        />
      )}

      {/* Create user */}
      <Sheet open={createOpen} onOpenChange={setCreateOpen}>
        <SheetContent className="w-full overflow-y-auto sm:max-w-lg">
          <SheetHeader>
            <SheetTitle>{t("newUser")}</SheetTitle>
            <SheetDescription>{t("create.description")}</SheetDescription>
          </SheetHeader>
          <form
            onSubmit={createForm.handleSubmit(onCreateSubmit)}
            className="space-y-4 px-4 pb-4"
            noValidate
          >
            <div className="space-y-1.5">
              <Label htmlFor="new-user-email">{tc("email")}</Label>
              <Input
                id="new-user-email"
                type="email"
                aria-invalid={!!createForm.formState.errors.email}
                {...createForm.register("email")}
              />
              {createForm.formState.errors.email && (
                <p className="text-destructive text-sm">
                  {createForm.formState.errors.email.message}
                </p>
              )}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="new-user-first">{t("fields.firstName")}</Label>
                <Input
                  id="new-user-first"
                  aria-invalid={!!createForm.formState.errors.firstName}
                  {...createForm.register("firstName")}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="new-user-last">{t("fields.lastName")}</Label>
                <Input
                  id="new-user-last"
                  aria-invalid={!!createForm.formState.errors.lastName}
                  {...createForm.register("lastName")}
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="new-user-display">
                {t("fields.displayName")}
              </Label>
              <Input
                id="new-user-display"
                aria-invalid={!!createForm.formState.errors.displayName}
                {...createForm.register("displayName")}
              />
              {createForm.formState.errors.displayName && (
                <p className="text-destructive text-sm">
                  {createForm.formState.errors.displayName.message}
                </p>
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="new-user-title">{t("fields.jobTitle")}</Label>
              <Input id="new-user-title" {...createForm.register("jobTitle")} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="new-user-department">
                {t("fields.department")}
              </Label>
              <Select
                value={createForm.watch("departmentId") || undefined}
                onValueChange={(v) =>
                  createForm.setValue("departmentId", v, {
                    shouldValidate: true,
                  })
                }
              >
                <SelectTrigger id="new-user-department">
                  <SelectValue placeholder={t("fields.noDepartment")} />
                </SelectTrigger>
                <SelectContent>
                  {departments.map((d) => (
                    <SelectItem key={d.id} value={d.id}>
                      {d.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>{t("fields.roles")}</Label>
              <div className="space-y-2 rounded-md border p-3">
                {roles.length === 0 ? (
                  <p className="text-muted-foreground text-sm">
                    {t("fields.noRolesAvailable")}
                  </p>
                ) : (
                  roles.map((role) => (
                    <div key={role.key} className="flex items-center gap-2">
                      <Checkbox
                        id={`new-user-role-${role.key}`}
                        checked={selectedRoleKeys.has(role.key)}
                        onCheckedChange={(checked) =>
                          setSelectedRoleKeys((prev) => {
                            const next = new Set(prev);
                            if (checked) next.add(role.key);
                            else next.delete(role.key);
                            return next;
                          })
                        }
                      />
                      <Label
                        htmlFor={`new-user-role-${role.key}`}
                        className="font-normal"
                      >
                        {roleLabels.role(role.key, role.name)}
                      </Label>
                    </div>
                  ))
                )}
              </div>
            </div>
            <Button
              type="submit"
              className="w-full"
              disabled={createForm.formState.isSubmitting}
            >
              {t("create.submit")}
            </Button>
          </form>
        </SheetContent>
      </Sheet>

      {/* User detail */}
      <Sheet
        open={detailUser !== null}
        onOpenChange={(open) => !open && setDetailUser(null)}
      >
        <SheetContent className="w-full overflow-y-auto sm:max-w-lg">
          {detailUser && (
            <>
              <SheetHeader>
                <SheetTitle>{detailUser.displayName}</SheetTitle>
                <SheetDescription>{detailUser.email}</SheetDescription>
              </SheetHeader>
              <div className="space-y-6 px-4 pb-4">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant={STATUS_VARIANT[detailUser.status]}>
                    {t(`status.${detailUser.status}`)}
                  </Badge>
                  <Badge variant="outline">
                    {detailUser.source === "DIRECTORY"
                      ? t("detail.directoryAccount")
                      : detailUser.authProvider === "LOCAL"
                        ? t("detail.localAccount")
                        : t("detail.entraAccount")}
                  </Badge>
                  {detailUser.lastLoginAt && (
                    <span className="text-muted-foreground text-xs">
                      {t("detail.lastLogin", {
                        when: formatDistanceToNow(
                          new Date(detailUser.lastLoginAt),
                          { addSuffix: true, locale: dateLocale },
                        ),
                      })}
                    </span>
                  )}
                </div>

                {detailUser.source === "DIRECTORY" && (
                  <p className="text-muted-foreground text-sm">
                    {t("detail.directoryNote")}
                  </p>
                )}
                {canManage && detailUser.source === "LOCAL" && (
                  <form
                    onSubmit={editForm.handleSubmit(onEditSubmit)}
                    className="space-y-3"
                    noValidate
                  >
                    <h3 className="text-sm font-semibold">
                      {t("detail.profile")}
                    </h3>
                    {detailUser.authProvider === "LOCAL" && (
                      <div className="space-y-1.5">
                        <Label htmlFor="edit-user-email">{tc("email")}</Label>
                        <Input
                          id="edit-user-email"
                          type="email"
                          aria-invalid={!!editForm.formState.errors.email}
                          {...editForm.register("email")}
                        />
                        {editForm.formState.errors.email && (
                          <p className="text-destructive text-sm" role="alert">
                            {editForm.formState.errors.email.message}
                          </p>
                        )}
                      </div>
                    )}
                    <div className="space-y-1.5">
                      <Label htmlFor="edit-user-display">
                        {t("fields.displayName")}
                      </Label>
                      <Input
                        id="edit-user-display"
                        {...editForm.register("displayName")}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="edit-user-title">
                        {t("fields.jobTitle")}
                      </Label>
                      <Input
                        id="edit-user-title"
                        {...editForm.register("jobTitle")}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="edit-user-department">
                        {t("fields.department")}
                      </Label>
                      <Select
                        value={editForm.watch("departmentId") || undefined}
                        onValueChange={(v) =>
                          editForm.setValue("departmentId", v, {
                            shouldValidate: true,
                          })
                        }
                      >
                        <SelectTrigger id="edit-user-department">
                          <SelectValue placeholder={t("fields.noDepartment")} />
                        </SelectTrigger>
                        <SelectContent>
                          {departments.map((d) => (
                            <SelectItem key={d.id} value={d.id}>
                              {d.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <Button
                      type="submit"
                      size="sm"
                      disabled={editForm.formState.isSubmitting}
                    >
                      {t("detail.saveChanges")}
                    </Button>
                  </form>
                )}

                <EffectivePermissions userId={detailUser.id} />

                {canManage && (
                  <div className="space-y-2 border-t pt-4">
                    <h3 className="text-sm font-semibold">
                      {t("detail.roles")}
                    </h3>
                    <div className="flex flex-wrap gap-2">
                      {detailUser.roleKeys.length === 0 && (
                        <span className="text-muted-foreground text-sm">
                          {t("detail.noRoles")}
                        </span>
                      )}
                      {detailUser.roleKeys.map((key) => (
                        <Badge key={key} variant="outline" className="gap-1">
                          {roleLabels.role(key, key)}
                          <button
                            type="button"
                            aria-label={t("detail.removeRole", {
                              role: roleLabels.role(key, key),
                            })}
                            className="hover:text-destructive"
                            onClick={() => handleRemoveRole(key)}
                          >
                            ×
                          </button>
                        </Badge>
                      ))}
                    </div>
                    {roles.length > 0 && (
                      <div className="flex gap-2">
                        <Select
                          value={addRoleKey}
                          onValueChange={setAddRoleKey}
                        >
                          <SelectTrigger className="flex-1">
                            <SelectValue
                              placeholder={t("detail.addRolePlaceholder")}
                            />
                          </SelectTrigger>
                          <SelectContent>
                            {roles
                              .filter(
                                (r) => !detailUser.roleKeys.includes(r.key),
                              )
                              .map((r) => (
                                <SelectItem key={r.key} value={r.key}>
                                  {roleLabels.role(r.key, r.name)}
                                </SelectItem>
                              ))}
                          </SelectContent>
                        </Select>
                        <Button
                          type="button"
                          variant="outline"
                          disabled={!addRoleKey}
                          onClick={handleAddRole}
                        >
                          {t("detail.assign")}
                        </Button>
                      </div>
                    )}
                  </div>
                )}

                {canManage && (
                  <div className="space-y-2 border-t pt-4">
                    <h3 className="text-sm font-semibold">
                      {t("detail.account")}
                    </h3>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          setEnableTarget({
                            user: detailUser,
                            enable: detailUser.status === "DISABLED",
                          })
                        }
                      >
                        {detailUser.status === "DISABLED"
                          ? t("detail.enableUser")
                          : t("detail.disableUser")}
                      </Button>
                      {detailUser.authProvider === "LOCAL" && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => setResetPasswordTarget(detailUser)}
                        >
                          <KeyRound aria-hidden /> {t("detail.resetPassword")}
                        </Button>
                      )}
                    </div>
                  </div>
                )}

                <div className="space-y-2 border-t pt-4">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold">
                      {t("detail.sessions")}
                    </h3>
                    {canManage && sessions && sessions.length > 0 && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setRevokeSessionsTarget(detailUser)}
                      >
                        {t("detail.revokeAll")}
                      </Button>
                    )}
                  </div>
                  {sessions === null ? (
                    <p className="text-muted-foreground text-sm">
                      {tc("loading")}
                    </p>
                  ) : sessions.length === 0 ? (
                    <p className="text-muted-foreground text-sm">
                      {t("detail.noSessions")}
                    </p>
                  ) : (
                    <ul className="space-y-1 text-sm">
                      {sessions.map((s) => (
                        <li
                          key={s.id}
                          className="text-muted-foreground flex justify-between gap-2"
                        >
                          <span className="truncate">
                            {s.userAgent ?? t("detail.unknownDevice")}
                          </span>
                          <span>
                            {formatDistanceToNow(new Date(s.lastSeenAt), {
                              addSuffix: true,
                              locale: dateLocale,
                            })}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>

      <ConfirmationDialog
        open={enableTarget !== null}
        onOpenChange={(open) => !open && setEnableTarget(null)}
        title={
          enableTarget?.enable
            ? t("enable.enableTitle")
            : t("enable.disableTitle")
        }
        description={
          enableTarget?.enable
            ? t("enable.enableDescription")
            : t("enable.disableDescription")
        }
        confirmLabel={
          enableTarget?.enable
            ? t("enable.enableConfirm")
            : t("enable.disableConfirm")
        }
        cancelLabel={tc("cancel")}
        variant={enableTarget?.enable ? "default" : "destructive"}
        isConfirming={isBusy}
        onConfirm={handleSetEnabled}
      />

      <ConfirmationDialog
        open={revokeSessionsTarget !== null}
        onOpenChange={(open) => !open && setRevokeSessionsTarget(null)}
        title={t("revoke.title")}
        description={t("revoke.description")}
        confirmLabel={t("revoke.confirm")}
        cancelLabel={tc("cancel")}
        variant="destructive"
        isConfirming={isBusy}
        onConfirm={handleRevokeSessions}
      />

      <Dialog
        open={resetPasswordTarget !== null}
        onOpenChange={(open) => {
          if (!open) {
            setResetPasswordTarget(null);
            setNewPassword("");
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("reset.title")}</DialogTitle>
            <DialogDescription>
              {t("reset.description", {
                name: resetPasswordTarget?.displayName ?? "",
              })}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="admin-new-password">{t("reset.newPassword")}</Label>
            <Input
              id="admin-new-password"
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              autoComplete="new-password"
            />
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setResetPasswordTarget(null)}
              disabled={isBusy}
            >
              {tc("cancel")}
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={handleResetPassword}
              disabled={isBusy || !newPassword}
            >
              {t("reset.title")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

interface PermissionSource {
  permission: string;
  roleKey: string;
  via:
    { kind: "direct" } | { kind: "group"; groupId: string; groupName: string };
}

/** Every permission this person effectively has, and which role (direct or through which group) grants it. */
function EffectivePermissions({ userId }: { userId: string }) {
  const t = useTranslations("adminUsers");
  const tc = useTranslations("common");
  const roleLabels = useRoleLabels();
  const [sources, setSources] = useState<PermissionSource[] | null>(null);

  useEffect(() => {
    setSources(null);
    getJson<PermissionSource[]>(`/api/v1/users/${userId}/permissions`)
      .then(setSources)
      .catch(() => setSources([]));
  }, [userId]);

  const byPermission = new Map<string, string[]>();
  for (const src of sources ?? []) {
    const label =
      src.via.kind === "direct"
        ? t("effective.viaDirect", {
            role: roleLabels.role(src.roleKey, src.roleKey),
          })
        : t("effective.viaGroup", {
            role: roleLabels.role(src.roleKey, src.roleKey),
            group: src.via.groupName,
          });
    byPermission.set(src.permission, [
      ...(byPermission.get(src.permission) ?? []),
      label,
    ]);
  }

  return (
    <div className="space-y-2 border-t pt-4">
      <h3 className="text-sm font-semibold">{t("effective.heading")}</h3>
      {sources === null ? (
        <p className="text-muted-foreground text-sm">{tc("loading")}</p>
      ) : byPermission.size === 0 ? (
        <p className="text-muted-foreground text-sm">{t("effective.none")}</p>
      ) : (
        <ul className="space-y-1 text-sm">
          {[...byPermission.entries()].map(([permission, from]) => (
            <li key={permission}>
              <code className="text-xs">{permission}</code>{" "}
              <span className="text-muted-foreground">— {from.join(", ")}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
