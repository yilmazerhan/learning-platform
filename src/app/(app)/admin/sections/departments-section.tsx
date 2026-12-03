"use client";

import { useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import type { ColumnDef } from "@tanstack/react-table";
import { Building2 } from "lucide-react";
import { DataTable } from "@/components/app/data-table";
import { EmptyState } from "@/components/app/empty-state";
import { ErrorState } from "@/components/app/error-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { useToast } from "@/hooks/use-toast";
import {
  ApiError,
  CSRF_COOKIE_NAME,
  getJson,
  patchJson,
  postJson,
} from "@/lib/api-client";
import { UserPicker, type UserOption } from "../user-picker";

interface DepartmentDto {
  id: string;
  key: string;
  name: string;
  managerId: string | null;
  managerName: string | null;
  parentId: string | null;
  isActive: boolean;
}

function makeDepartmentFormSchema(required: string) {
  return z.object({
    key: z.string().min(1, required),
    name: z.string().min(1, required),
  });
}
type DepartmentFormValues = z.infer<
  ReturnType<typeof makeDepartmentFormSchema>
>;

export function DepartmentsSection() {
  const t = useTranslations("adminDepartments");
  const tc = useTranslations("common");
  const { toast } = useToast();
  const departmentFormSchema = useMemo(
    () => makeDepartmentFormSchema(t("validation.required")),
    [t],
  );
  const [departments, setDepartments] = useState<DepartmentDto[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [createManager, setCreateManager] = useState<UserOption | null>(null);
  const [createIsActive, setCreateIsActive] = useState(true);

  const [editDepartment, setEditDepartment] = useState<DepartmentDto | null>(
    null,
  );
  const [editManager, setEditManager] = useState<UserOption | null>(null);
  const [editIsActive, setEditIsActive] = useState(true);

  async function load() {
    setError(null);
    try {
      const data = await getJson<DepartmentDto[]>("/api/v1/departments");
      setDepartments(data);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : tc("genericError"));
    }
  }

  useEffect(() => {
    load();
  }, []);

  const createForm = useForm<DepartmentFormValues>({
    resolver: zodResolver(departmentFormSchema),
  });
  const editForm = useForm<DepartmentFormValues>({
    resolver: zodResolver(departmentFormSchema),
  });

  useEffect(() => {
    if (editDepartment) {
      editForm.reset({ key: editDepartment.key, name: editDepartment.name });
      setEditManager(
        editDepartment.managerId && editDepartment.managerName
          ? {
              id: editDepartment.managerId,
              displayName: editDepartment.managerName,
              email: "",
            }
          : null,
      );
      setEditIsActive(editDepartment.isActive);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- editForm identity is stable.
  }, [editDepartment]);

  async function onCreateSubmit(values: DepartmentFormValues) {
    try {
      await postJson(
        "/api/v1/departments",
        {
          key: values.key,
          name: values.name,
          managerId: createManager?.id ?? null,
          isActive: createIsActive,
        },
        { csrfCookieName: CSRF_COOKIE_NAME },
      );
      toast({ title: t("toast.created") });
      setCreateOpen(false);
      createForm.reset();
      setCreateManager(null);
      setCreateIsActive(true);
      await load();
    } catch (err) {
      toast({
        title: err instanceof ApiError ? err.message : t("toast.createFailed"),
        variant: "destructive",
      });
    }
  }

  async function onEditSubmit(values: DepartmentFormValues) {
    if (!editDepartment) return;
    try {
      const updated = await patchJson<DepartmentDto>(
        `/api/v1/departments/${editDepartment.id}`,
        {
          key: values.key,
          name: values.name,
          managerId: editManager?.id ?? null,
          isActive: editIsActive,
        },
        { csrfCookieName: CSRF_COOKIE_NAME },
      );
      toast({ title: t("toast.updated") });
      setDepartments((prev) =>
        prev ? prev.map((d) => (d.id === updated.id ? updated : d)) : prev,
      );
      setEditDepartment(null);
    } catch (err) {
      toast({
        title: err instanceof ApiError ? err.message : t("toast.updateFailed"),
        variant: "destructive",
      });
    }
  }

  const columns: ColumnDef<DepartmentDto>[] = [
    {
      accessorKey: "name",
      header: t("columns.department"),
      cell: ({ row }) => (
        <button
          type="button"
          className="font-medium hover:underline"
          onClick={() => setEditDepartment(row.original)}
        >
          {row.original.name}
        </button>
      ),
    },
    { accessorKey: "key", header: t("columns.key") },
    {
      accessorKey: "managerName",
      header: t("columns.manager"),
      cell: ({ row }) => row.original.managerName ?? "—",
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
  ];

  if (error) return <ErrorState message={error} onRetry={load} />;
  if (!departments)
    return <p className="text-muted-foreground text-sm">{tc("loading")}</p>;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">{t("title")}</h2>
        <Button
          onClick={() => {
            createForm.reset();
            setCreateManager(null);
            setCreateIsActive(true);
            setCreateOpen(true);
          }}
        >
          {t("newDepartment")}
        </Button>
      </div>

      {departments.length === 0 ? (
        <EmptyState icon={Building2} title={t("empty")} />
      ) : (
        <DataTable
          columns={columns}
          data={departments}
          emptyMessage={t("emptyTable")}
          searchText={(d) => [d.name, d.key, d.managerName ?? ""].join(" ")}
          searchPlaceholder={t("searchPlaceholder")}
        />
      )}

      <Sheet open={createOpen} onOpenChange={setCreateOpen}>
        <SheetContent className="w-full overflow-y-auto sm:max-w-md">
          <SheetHeader>
            <SheetTitle>{t("newDepartment")}</SheetTitle>
          </SheetHeader>
          <form
            onSubmit={createForm.handleSubmit(onCreateSubmit)}
            className="space-y-4 px-4 pb-4"
            noValidate
          >
            <div className="space-y-1.5">
              <Label htmlFor="new-dept-key">{t("columns.key")}</Label>
              <Input id="new-dept-key" {...createForm.register("key")} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="new-dept-name">{tc("name")}</Label>
              <Input id="new-dept-name" {...createForm.register("name")} />
            </div>
            <div className="space-y-1.5">
              <Label>{t("columns.manager")}</Label>
              {createManager ? (
                <div className="flex items-center justify-between rounded-md border px-3 py-2 text-sm">
                  <span>{createManager.displayName}</span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setCreateManager(null)}
                  >
                    {t("clear")}
                  </Button>
                </div>
              ) : (
                <UserPicker onSelect={setCreateManager} />
              )}
            </div>
            <div className="flex items-center justify-between">
              <Label htmlFor="new-dept-active" className="font-normal">
                {t("active")}
              </Label>
              <Switch
                id="new-dept-active"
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
        open={editDepartment !== null}
        onOpenChange={(o) => !o && setEditDepartment(null)}
      >
        <SheetContent className="w-full overflow-y-auto sm:max-w-md">
          {editDepartment && (
            <>
              <SheetHeader>
                <SheetTitle>{editDepartment.name}</SheetTitle>
              </SheetHeader>
              <form
                onSubmit={editForm.handleSubmit(onEditSubmit)}
                className="space-y-4 px-4 pb-4"
                noValidate
              >
                <div className="space-y-1.5">
                  <Label htmlFor="edit-dept-key">{t("columns.key")}</Label>
                  <Input id="edit-dept-key" {...editForm.register("key")} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="edit-dept-name">{tc("name")}</Label>
                  <Input id="edit-dept-name" {...editForm.register("name")} />
                </div>
                <div className="space-y-1.5">
                  <Label>{t("columns.manager")}</Label>
                  {editManager ? (
                    <div className="flex items-center justify-between rounded-md border px-3 py-2 text-sm">
                      <span>{editManager.displayName}</span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => setEditManager(null)}
                      >
                        {t("clear")}
                      </Button>
                    </div>
                  ) : (
                    <UserPicker onSelect={setEditManager} />
                  )}
                </div>
                <div className="flex items-center justify-between">
                  <Label htmlFor="edit-dept-active" className="font-normal">
                    {t("active")}
                  </Label>
                  <Switch
                    id="edit-dept-active"
                    checked={editIsActive}
                    onCheckedChange={setEditIsActive}
                  />
                </div>
                <Button
                  type="submit"
                  className="w-full"
                  disabled={editForm.formState.isSubmitting}
                >
                  {t("edit.saveChanges")}
                </Button>
              </form>
            </>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}
