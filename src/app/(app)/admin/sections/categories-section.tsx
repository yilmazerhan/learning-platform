"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import type { ColumnDef } from "@tanstack/react-table";
import { Tags } from "lucide-react";
import { ConfirmationDialog } from "@/components/app/confirmation-dialog";
import { DataTable } from "@/components/app/data-table";
import { EmptyState } from "@/components/app/empty-state";
import { ErrorState } from "@/components/app/error-state";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import {
  ApiError,
  CSRF_COOKIE_NAME,
  deleteJson,
  getJson,
  patchJson,
  postJson,
} from "@/lib/api-client";

interface CategoryDto {
  id: string;
  key: string;
  name: string;
  position: number;
  courseCount: number;
}

function makeSchema(msg: (key: "required" | "position") => string) {
  return z.object({
    name: z.string().trim().min(1, msg("required")).max(100),
    // Typed into a text box, so it arrives as a string.
    position: z
      .string()
      .trim()
      .refine((v) => v === "" || /^\d{1,5}$/.test(v), msg("position"))
      .refine((v) => v === "" || Number(v) <= 10_000, msg("position")),
  });
}
type FormValues = z.infer<ReturnType<typeof makeSchema>>;

/** Administration → Kategoriler: the categories courses are filed under. */
export function CategoriesSection() {
  const t = useTranslations("adminCategories");
  const tc = useTranslations("common");
  const { toast } = useToast();
  const [categories, setCategories] = useState<CategoryDto[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  // `undefined` = dialog closed, `null` = creating, an object = editing it.
  const [editing, setEditing] = useState<CategoryDto | null | undefined>(
    undefined,
  );
  const [deleting, setDeleting] = useState<CategoryDto | null>(null);
  const [busy, setBusy] = useState(false);

  const schema = useMemo(() => makeSchema((k) => t(`validation.${k}`)), [t]);
  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { name: "", position: "" },
  });

  const load = useCallback(async () => {
    setError(null);
    try {
      setCategories(await getJson<CategoryDto[]>("/api/v1/categories"));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : tc("genericError"));
    }
  }, [tc]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (editing === undefined) return;
    form.reset({
      name: editing?.name ?? "",
      position: editing ? String(editing.position) : "",
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- form identity is stable.
  }, [editing]);

  async function onSubmit(values: FormValues) {
    const position =
      values.position === "" ? undefined : Number(values.position);
    try {
      if (editing) {
        await patchJson(
          `/api/v1/categories/${editing.id}`,
          {
            name: values.name,
            ...(position !== undefined ? { position } : {}),
          },
          { csrfCookieName: CSRF_COOKIE_NAME },
        );
        toast({ title: t("toast.updated") });
      } else {
        await postJson(
          "/api/v1/categories",
          {
            name: values.name,
            ...(position !== undefined ? { position } : {}),
          },
          { csrfCookieName: CSRF_COOKIE_NAME },
        );
        toast({ title: t("toast.created") });
      }
      setEditing(undefined);
      await load();
    } catch (err) {
      toast({
        title:
          err instanceof ApiError
            ? err.message
            : t(editing ? "toast.updateFailed" : "toast.createFailed"),
        variant: "destructive",
      });
    }
  }

  async function confirmDelete() {
    if (!deleting) return;
    setBusy(true);
    try {
      await deleteJson(`/api/v1/categories/${deleting.id}`, {
        csrfCookieName: CSRF_COOKIE_NAME,
      });
      toast({ title: t("toast.deleted") });
      setDeleting(null);
      await load();
    } catch (err) {
      toast({
        title: err instanceof ApiError ? err.message : t("toast.deleteFailed"),
        variant: "destructive",
      });
    } finally {
      setBusy(false);
    }
  }

  const columns: ColumnDef<CategoryDto>[] = [
    {
      accessorKey: "name",
      header: t("columns.name"),
      cell: ({ row }) => (
        <button
          type="button"
          className="font-medium hover:underline"
          onClick={() => setEditing(row.original)}
        >
          {row.original.name}
        </button>
      ),
    },
    { accessorKey: "key", header: t("columns.key") },
    { accessorKey: "position", header: t("columns.position") },
    { accessorKey: "courseCount", header: t("columns.courses") },
    {
      id: "actions",
      header: tc("actions"),
      cell: ({ row }) => (
        <div className="flex gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setEditing(row.original)}
          >
            {tc("edit")}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setDeleting(row.original)}
          >
            {t("delete")}
          </Button>
        </div>
      ),
    },
  ];

  if (error) return <ErrorState message={error} onRetry={load} />;
  if (!categories)
    return <p className="text-muted-foreground text-sm">{tc("loading")}</p>;

  const blocked = deleting !== null && deleting.courseCount > 0;
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold">{t("title")}</h2>
          <p className="text-muted-foreground text-sm">{t("description")}</p>
        </div>
        <Button onClick={() => setEditing(null)}>{t("newCategory")}</Button>
      </div>

      {categories.length === 0 ? (
        <EmptyState icon={Tags} title={t("empty")} />
      ) : (
        <DataTable
          columns={columns}
          data={categories}
          emptyMessage={t("emptyTable")}
          searchText={(c) => `${c.name} ${c.key}`}
          searchPlaceholder={t("searchPlaceholder")}
        />
      )}

      <Dialog
        open={editing !== undefined}
        onOpenChange={(o) => !o && setEditing(undefined)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {editing ? t("form.editTitle") : t("form.createTitle")}
            </DialogTitle>
          </DialogHeader>
          <form
            onSubmit={form.handleSubmit(onSubmit)}
            className="space-y-4"
            noValidate
          >
            <div className="space-y-1.5">
              <Label htmlFor="category-name">{t("form.name")}</Label>
              <Input
                id="category-name"
                aria-invalid={!!form.formState.errors.name}
                {...form.register("name")}
              />
              {form.formState.errors.name && (
                <p className="text-destructive text-sm" role="alert">
                  {form.formState.errors.name.message}
                </p>
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="category-position">{t("form.position")}</Label>
              <Input
                id="category-position"
                inputMode="numeric"
                className="w-28"
                aria-invalid={!!form.formState.errors.position}
                {...form.register("position")}
              />
              <p className="text-muted-foreground text-xs">
                {t("form.positionHint")}
              </p>
              {form.formState.errors.position && (
                <p className="text-destructive text-sm" role="alert">
                  {form.formState.errors.position.message}
                </p>
              )}
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setEditing(undefined)}
              >
                {tc("cancel")}
              </Button>
              <Button type="submit" disabled={form.formState.isSubmitting}>
                {editing ? t("form.save") : t("form.create")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmationDialog
        open={deleting !== null}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={t("deleteTitle")}
        description={
          blocked
            ? t("deleteBlocked", { count: deleting?.courseCount ?? 0 })
            : t("deleteDescription", { name: deleting?.name ?? "" })
        }
        confirmLabel={t("delete")}
        cancelLabel={tc("cancel")}
        variant="destructive"
        isConfirming={busy}
        onConfirm={() => {
          if (blocked) setDeleting(null);
          else void confirmDelete();
        }}
      />
    </div>
  );
}
