"use client";

import { useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import type { ColumnDef } from "@tanstack/react-table";
import { UsersRound } from "lucide-react";
import { DataTable } from "@/components/app/data-table";
import { EmptyState } from "@/components/app/empty-state";
import { ErrorState } from "@/components/app/error-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet";
import { SearchInput } from "@/components/app/search-input";
import { matchesQuery } from "@/lib/search";
import { useToast } from "@/hooks/use-toast";
import {
  ApiError,
  CSRF_COOKIE_NAME,
  deleteJson,
  getJson,
  patchJson,
  postJson,
  putJson,
} from "@/lib/api-client";
import { useRoleLabels } from "../role-labels";
import { UserPicker } from "../user-picker";
import { GroupRoleApplyDialog } from "./group-role-apply-dialog";

interface GroupDto {
  id: string;
  key: string;
  name: string;
  description: string | null;
  isActive: boolean;
  memberCount: number;
  source: "LOCAL" | "DIRECTORY";
  roleKeys: string[];
}

interface GroupMemberDto {
  userId: string;
  displayName: string;
  email: string;
}

function makeGroupFormSchema(required: string) {
  return z.object({
    key: z.string().min(1, required),
    name: z.string().min(1, required),
    description: z.string().optional(),
  });
}
type GroupFormValues = z.infer<ReturnType<typeof makeGroupFormSchema>>;

export function GroupsSection({ canEditRoles }: { canEditRoles: boolean }) {
  const t = useTranslations("adminGroups");
  const tc = useTranslations("common");
  const roleLabels = useRoleLabels();
  const { toast } = useToast();
  const groupFormSchema = useMemo(
    () => makeGroupFormSchema(t("validation.required")),
    [t],
  );
  const [groups, setGroups] = useState<GroupDto[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [createIsActive, setCreateIsActive] = useState(true);

  const [editGroup, setEditGroup] = useState<GroupDto | null>(null);
  const [editIsActive, setEditIsActive] = useState(true);

  const [rolesGroup, setRolesGroup] = useState<GroupDto | null>(null);
  const [membersGroup, setMembersGroup] = useState<GroupDto | null>(null);
  const [members, setMembers] = useState<GroupMemberDto[] | null>(null);
  const [memberQuery, setMemberQuery] = useState("");
  const [applyGroup, setApplyGroup] = useState<GroupDto | null>(null);

  async function load() {
    setError(null);
    try {
      const data = await getJson<GroupDto[]>("/api/v1/groups");
      setGroups(data);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : tc("genericError"));
    }
  }

  useEffect(() => {
    load();
  }, []);

  useEffect(() => {
    setMemberQuery("");
    if (!membersGroup) {
      setMembers(null);
      return;
    }
    getJson<GroupMemberDto[]>(`/api/v1/groups/${membersGroup.id}/members`)
      .then(setMembers)
      .catch(() => setMembers([]));
  }, [membersGroup]);

  const visibleMembers = (members ?? []).filter((m) =>
    matchesQuery(`${m.displayName} ${m.email}`, memberQuery),
  );

  const createForm = useForm<GroupFormValues>({
    resolver: zodResolver(groupFormSchema),
  });
  const editForm = useForm<GroupFormValues>({
    resolver: zodResolver(groupFormSchema),
  });

  useEffect(() => {
    if (editGroup) {
      editForm.reset({
        key: editGroup.key,
        name: editGroup.name,
        description: editGroup.description ?? "",
      });
      setEditIsActive(editGroup.isActive);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- editForm identity is stable.
  }, [editGroup]);

  async function onCreateSubmit(values: GroupFormValues) {
    try {
      await postJson(
        "/api/v1/groups",
        {
          key: values.key,
          name: values.name,
          description: values.description || undefined,
          isActive: createIsActive,
        },
        { csrfCookieName: CSRF_COOKIE_NAME },
      );
      toast({ title: t("toast.created") });
      setCreateOpen(false);
      createForm.reset();
      setCreateIsActive(true);
      await load();
    } catch (err) {
      toast({
        title: err instanceof ApiError ? err.message : t("toast.createFailed"),
        variant: "destructive",
      });
    }
  }

  async function onEditSubmit(values: GroupFormValues) {
    if (!editGroup) return;
    try {
      const updated = await patchJson<GroupDto>(
        `/api/v1/groups/${editGroup.id}`,
        {
          key: values.key,
          name: values.name,
          description: values.description || undefined,
          isActive: editIsActive,
        },
        { csrfCookieName: CSRF_COOKIE_NAME },
      );
      toast({ title: t("toast.updated") });
      setGroups((prev) =>
        prev ? prev.map((g) => (g.id === updated.id ? updated : g)) : prev,
      );
      setEditGroup(null);
    } catch (err) {
      toast({
        title: err instanceof ApiError ? err.message : t("toast.updateFailed"),
        variant: "destructive",
      });
    }
  }

  async function handleAddMember(userId: string) {
    if (!membersGroup) return;
    try {
      await postJson(
        `/api/v1/groups/${membersGroup.id}/members`,
        { userId },
        { csrfCookieName: CSRF_COOKIE_NAME },
      );
      const refreshed = await getJson<GroupMemberDto[]>(
        `/api/v1/groups/${membersGroup.id}/members`,
      );
      setMembers(refreshed);
      setGroups((prev) =>
        prev
          ? prev.map((g) =>
              g.id === membersGroup.id
                ? { ...g, memberCount: refreshed.length }
                : g,
            )
          : prev,
      );
      toast({ title: t("toast.memberAdded") });
    } catch (err) {
      toast({
        title:
          err instanceof ApiError ? err.message : t("toast.memberAddFailed"),
        variant: "destructive",
      });
    }
  }

  async function handleRemoveMember(userId: string) {
    if (!membersGroup) return;
    try {
      await deleteJson(`/api/v1/groups/${membersGroup.id}/members/${userId}`, {
        csrfCookieName: CSRF_COOKIE_NAME,
      });
      setMembers((prev) => prev?.filter((m) => m.userId !== userId) ?? null);
      setGroups((prev) =>
        prev
          ? prev.map((g) =>
              g.id === membersGroup.id
                ? { ...g, memberCount: Math.max(0, g.memberCount - 1) }
                : g,
            )
          : prev,
      );
      toast({ title: t("toast.memberRemoved") });
    } catch (err) {
      toast({
        title:
          err instanceof ApiError ? err.message : t("toast.memberRemoveFailed"),
        variant: "destructive",
      });
    }
  }

  const columns: ColumnDef<GroupDto>[] = [
    {
      accessorKey: "name",
      header: t("columns.group"),
      cell: ({ row }) => (
        <button
          type="button"
          className="font-medium hover:underline"
          onClick={() => setEditGroup(row.original)}
        >
          {row.original.name}
        </button>
      ),
    },
    {
      accessorKey: "source",
      header: t("columns.source"),
      cell: ({ row }) => (
        <Badge
          variant={
            row.original.source === "DIRECTORY" ? "default" : "secondary"
          }
        >
          {t(`source.${row.original.source}`)}
        </Badge>
      ),
    },
    {
      id: "roles",
      header: t("columns.roles"),
      cell: ({ row }) => (
        <button
          type="button"
          className="hover:underline"
          onClick={() => setRolesGroup(row.original)}
        >
          {row.original.roleKeys.length === 0
            ? t("giveRole")
            : row.original.roleKeys
                .map((key) => roleLabels.role(key, key))
                .join(", ")}
        </button>
      ),
    },
    {
      accessorKey: "isActive",
      header: tc("status"),
      cell: ({ row }) => (
        <Badge variant={row.original.isActive ? "success" : "secondary"}>
          {row.original.isActive ? t("active") : t("inactive")}
        </Badge>
      ),
    },
    {
      accessorKey: "memberCount",
      header: t("columns.members"),
      cell: ({ row }) => (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setMembersGroup(row.original)}
        >
          {t("viewMembers")} ({row.original.memberCount})
        </Button>
      ),
    },
  ];

  if (error) return <ErrorState message={error} onRetry={load} />;
  if (!groups)
    return <p className="text-muted-foreground text-sm">{tc("loading")}</p>;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">{t("title")}</h2>
        <Button
          onClick={() => {
            createForm.reset();
            setCreateIsActive(true);
            setCreateOpen(true);
          }}
        >
          {t("newGroup")}
        </Button>
      </div>

      {groups.length === 0 ? (
        <EmptyState icon={UsersRound} title={t("empty")} />
      ) : (
        <DataTable
          columns={columns}
          data={groups}
          emptyMessage={t("emptyTable")}
          searchText={(g) =>
            [
              g.name,
              g.key,
              g.description ?? "",
              g.roleKeys.map((k) => roleLabels.role(k, k)).join(" "),
            ].join(" ")
          }
          searchPlaceholder={t("searchPlaceholder")}
        />
      )}

      <Sheet open={createOpen} onOpenChange={setCreateOpen}>
        <SheetContent className="w-full overflow-y-auto sm:max-w-md">
          <SheetHeader>
            <SheetTitle>{t("newGroup")}</SheetTitle>
          </SheetHeader>
          <form
            onSubmit={createForm.handleSubmit(onCreateSubmit)}
            className="space-y-4 px-4 pb-4"
            noValidate
          >
            <div className="space-y-1.5">
              <Label htmlFor="new-group-key">{t("fields.key")}</Label>
              <Input
                id="new-group-key"
                aria-invalid={!!createForm.formState.errors.key}
                {...createForm.register("key")}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="new-group-name">{tc("name")}</Label>
              <Input
                id="new-group-name"
                aria-invalid={!!createForm.formState.errors.name}
                {...createForm.register("name")}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="new-group-description">
                {t("fields.description")}
              </Label>
              <Textarea
                id="new-group-description"
                {...createForm.register("description")}
              />
            </div>
            <div className="flex items-center justify-between">
              <Label htmlFor="new-group-active" className="font-normal">
                {t("active")}
              </Label>
              <Switch
                id="new-group-active"
                checked={createIsActive}
                onCheckedChange={setCreateIsActive}
              />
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

      <Sheet
        open={editGroup !== null}
        onOpenChange={(o) => !o && setEditGroup(null)}
      >
        <SheetContent className="w-full overflow-y-auto sm:max-w-md">
          {editGroup && (
            <>
              <SheetHeader>
                <SheetTitle>{editGroup.name}</SheetTitle>
              </SheetHeader>
              <form
                onSubmit={editForm.handleSubmit(onEditSubmit)}
                className="space-y-4 px-4 pb-4"
                noValidate
              >
                {editGroup.source === "DIRECTORY" && (
                  <p className="text-muted-foreground text-sm">
                    {t("edit.directoryNote")}
                  </p>
                )}
                <div className="space-y-1.5">
                  <Label htmlFor="edit-group-key">{t("fields.key")}</Label>
                  <Input
                    id="edit-group-key"
                    disabled={editGroup.source === "DIRECTORY"}
                    {...editForm.register("key")}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="edit-group-name">{tc("name")}</Label>
                  <Input
                    id="edit-group-name"
                    disabled={editGroup.source === "DIRECTORY"}
                    {...editForm.register("name")}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="edit-group-description">
                    {t("fields.description")}
                  </Label>
                  <Textarea
                    id="edit-group-description"
                    {...editForm.register("description")}
                  />
                </div>
                <div className="flex items-center justify-between">
                  <Label htmlFor="edit-group-active" className="font-normal">
                    {t("active")}
                  </Label>
                  <Switch
                    id="edit-group-active"
                    checked={editIsActive}
                    onCheckedChange={setEditIsActive}
                  />
                </div>
                <Button
                  type="submit"
                  className="w-full"
                  disabled={
                    editForm.formState.isSubmitting ||
                    editGroup.source === "DIRECTORY"
                  }
                >
                  {t("edit.saveChanges")}
                </Button>
              </form>
            </>
          )}
        </SheetContent>
      </Sheet>

      <Sheet
        open={membersGroup !== null}
        onOpenChange={(o) => !o && setMembersGroup(null)}
      >
        <SheetContent className="w-full overflow-y-auto sm:max-w-md">
          {membersGroup && (
            <>
              <SheetHeader>
                <SheetTitle>
                  {t("members.title", { name: membersGroup.name })}
                </SheetTitle>
                <SheetDescription>{t("members.description")}</SheetDescription>
              </SheetHeader>
              <div className="space-y-4 px-4 pb-4">
                {membersGroup.source === "DIRECTORY" ? (
                  <p className="text-muted-foreground text-sm">
                    {t("members.directoryNote")}
                  </p>
                ) : (
                  <UserPicker
                    placeholder={t("members.searchPlaceholder")}
                    onSelect={(u) => handleAddMember(u.id)}
                  />
                )}
                {members === null ? (
                  <p className="text-muted-foreground text-sm">
                    {tc("loading")}
                  </p>
                ) : members.length === 0 ? (
                  <p className="text-muted-foreground text-sm">
                    {t("members.none")}
                  </p>
                ) : (
                  <>
                    <SearchInput
                      value={memberQuery}
                      onChange={setMemberQuery}
                      placeholder={t("members.searchMembers")}
                      label={t("members.searchLabel")}
                      className="max-w-none"
                    />
                    {visibleMembers.length === 0 ? (
                      <p className="text-muted-foreground text-sm">
                        {t("members.noMatch", { query: memberQuery.trim() })}
                      </p>
                    ) : (
                      <ul className="divide-y rounded-md border">
                        {visibleMembers.map((m) => (
                          <li
                            key={m.userId}
                            className="flex items-center justify-between gap-2 px-3 py-2 text-sm"
                          >
                            <span>
                              {m.displayName}{" "}
                              <span className="text-muted-foreground">
                                {m.email}
                              </span>
                            </span>
                            {membersGroup.source === "LOCAL" && (
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={() => handleRemoveMember(m.userId)}
                              >
                                {t("members.remove")}
                              </Button>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                  </>
                )}
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>
      <GroupRoleApplyDialog
        group={applyGroup}
        onClose={() => setApplyGroup(null)}
      />
      <GroupRolesSheet
        group={rolesGroup}
        canEdit={canEditRoles}
        onClose={() => setRolesGroup(null)}
        onSaved={(updated) => {
          setGroups((prev) =>
            prev ? prev.map((g) => (g.id === updated.id ? updated : g)) : prev,
          );
          setRolesGroup(null);
          if (updated.roleKeys.length > 0 && updated.memberCount > 0)
            setApplyGroup(updated);
        }}
      />
    </div>
  );
}

interface RoleOption {
  id: string;
  key: string;
  name: string;
  isSystem: boolean;
}

/** Roles granted to a group reach every member; the member list's own page shows where each permission comes from. */
function GroupRolesSheet({
  group,
  canEdit,
  onClose,
  onSaved,
}: {
  group: GroupDto | null;
  canEdit: boolean;
  onClose: () => void;
  onSaved: (group: GroupDto) => void;
}) {
  const t = useTranslations("adminGroups");
  const tc = useTranslations("common");
  const roleLabels = useRoleLabels();
  const { toast } = useToast();
  const [roles, setRoles] = useState<RoleOption[] | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!group) return;
    setSelected(new Set(group.roleKeys));
    getJson<RoleOption[]>("/api/v1/admin/roles")
      .then(setRoles)
      .catch(() => setRoles([]));
  }, [group]);

  async function save() {
    if (!group) return;
    setSaving(true);
    try {
      const updated = await putJson<GroupDto>(
        `/api/v1/groups/${group.id}/roles`,
        { roleKeys: [...selected] },
        { csrfCookieName: CSRF_COOKIE_NAME },
      );
      toast({ title: t("toast.rolesSaved") });
      onSaved(updated);
    } catch (err) {
      toast({
        title:
          err instanceof ApiError ? err.message : t("toast.rolesSaveFailed"),
        variant: "destructive",
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Sheet open={group !== null} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-md">
        {group && (
          <>
            <SheetHeader>
              <SheetTitle>{t("roles.title", { name: group.name })}</SheetTitle>
              <SheetDescription>{t("roles.description")}</SheetDescription>
            </SheetHeader>
            <div className="space-y-3 px-4 pb-4">
              {roles === null ? (
                <p className="text-muted-foreground text-sm">{tc("loading")}</p>
              ) : (
                <ul className="space-y-2">
                  {roles.map((r) => (
                    <li key={r.key} className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        id={`group-role-${r.key}`}
                        checked={selected.has(r.key)}
                        disabled={!canEdit}
                        onChange={(e) =>
                          setSelected((prev) => {
                            const next = new Set(prev);
                            if (e.target.checked) next.add(r.key);
                            else next.delete(r.key);
                            return next;
                          })
                        }
                      />
                      <Label
                        htmlFor={`group-role-${r.key}`}
                        className="font-normal"
                      >
                        {roleLabels.role(r.key, r.name)}
                      </Label>
                    </li>
                  ))}
                </ul>
              )}
              {canEdit ? (
                <Button className="w-full" onClick={save} disabled={saving}>
                  {tc("save")}
                </Button>
              ) : (
                <p className="text-muted-foreground text-xs">
                  {t("roles.needPermission")}
                </p>
              )}
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
