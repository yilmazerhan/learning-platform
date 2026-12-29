"use client";

import { useEffect, useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import type { ColumnDef } from "@tanstack/react-table";
import { ScrollText } from "lucide-react";
import { DataTable } from "@/components/app/data-table";
import { EmptyState } from "@/components/app/empty-state";
import { ErrorState } from "@/components/app/error-state";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ApiError, getJson } from "@/lib/api-client";

interface AuditLogDto {
  id: string;
  actorId: string | null;
  actorEmail: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  createdAt: string;
}

/** Read-only — AuditLog is append-only (CLAUDE.md, SECURITY.md): no edit or delete affordance exists anywhere in this section. */
export function AuditLogsSection() {
  const t = useTranslations("adminAudit");
  const tc = useTranslations("common");
  const format = useFormatter();
  const [logs, setLogs] = useState<AuditLogDto[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [actionFilter, setActionFilter] = useState("");
  const [entityTypeFilter, setEntityTypeFilter] = useState("");
  const [entityIdFilter, setEntityIdFilter] = useState("");
  const [actorIdFilter, setActorIdFilter] = useState("");
  const [fromFilter, setFromFilter] = useState("");
  const [toFilter, setToFilter] = useState("");

  function buildFilterParams() {
    const params = new URLSearchParams();
    if (actionFilter) params.set("action", actionFilter);
    if (entityTypeFilter) params.set("entityType", entityTypeFilter);
    if (entityIdFilter) params.set("entityId", entityIdFilter);
    if (actorIdFilter) params.set("actorId", actorIdFilter);
    if (fromFilter)
      params.set("from", new Date(`${fromFilter}T00:00:00.000Z`).toISOString());
    if (toFilter)
      params.set("to", new Date(`${toFilter}T23:59:59.999Z`).toISOString());
    return params;
  }

  async function load() {
    setError(null);
    try {
      const params = buildFilterParams();
      params.set("pageSize", "100");
      const data = await getJson<AuditLogDto[]>(
        `/api/v1/admin/audit-logs?${params.toString()}`,
      );
      setLogs(data);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : tc("genericError"));
    }
  }

  const exportHref = (() => {
    const params = buildFilterParams();
    params.set("format", "csv");
    return `/api/v1/admin/audit-logs?${params.toString()}`;
  })();

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once on mount; the filter bar re-fetches explicitly.
  }, []);

  const columns: ColumnDef<AuditLogDto>[] = [
    {
      accessorKey: "createdAt",
      header: t("when"),
      cell: ({ row }) =>
        format.dateTime(new Date(row.original.createdAt), {
          dateStyle: "medium",
          timeStyle: "medium",
        }),
    },
    {
      accessorKey: "actorEmail",
      header: t("actor"),
      cell: ({ row }) => row.original.actorEmail ?? t("system"),
    },
    {
      accessorKey: "action",
      header: t("action"),
      cell: ({ row }) =>
        t.has(`actions.${row.original.action}`)
          ? t(`actions.${row.original.action}`)
          : row.original.action,
    },
    { accessorKey: "entityType", header: t("entityType") },
    {
      accessorKey: "entityId",
      header: t("entityId"),
      cell: ({ row }) => row.original.entityId ?? "—",
    },
  ];

  if (error) return <ErrorState message={error} onRetry={() => load()} />;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">{t("title")}</h2>
        <Button asChild variant="outline" size="sm">
          <a href={exportHref}>{t("exportCsv")}</a>
        </Button>
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          load();
        }}
        className="flex flex-wrap items-end gap-2"
      >
        <div className="space-y-1.5">
          <Label htmlFor="audit-filter-action">{t("action")}</Label>
          <Input
            id="audit-filter-action"
            value={actionFilter}
            onChange={(e) => setActionFilter(e.target.value)}
            placeholder="USER_CREATED"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="audit-filter-entity-type">{t("entityType")}</Label>
          <Input
            id="audit-filter-entity-type"
            value={entityTypeFilter}
            onChange={(e) => setEntityTypeFilter(e.target.value)}
            placeholder="User"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="audit-filter-entity-id">{t("entityId")}</Label>
          <Input
            id="audit-filter-entity-id"
            value={entityIdFilter}
            onChange={(e) => setEntityIdFilter(e.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="audit-filter-actor">{t("actorId")}</Label>
          <Input
            id="audit-filter-actor"
            value={actorIdFilter}
            onChange={(e) => setActorIdFilter(e.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="audit-filter-from">{t("from")}</Label>
          <Input
            id="audit-filter-from"
            type="date"
            value={fromFilter}
            onChange={(e) => setFromFilter(e.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="audit-filter-to">{t("to")}</Label>
          <Input
            id="audit-filter-to"
            type="date"
            value={toFilter}
            onChange={(e) => setToFilter(e.target.value)}
          />
        </div>
        <Button type="submit" variant="outline">
          {t("apply")}
        </Button>
      </form>

      {!logs ? (
        <p className="text-muted-foreground text-sm">{tc("loading")}</p>
      ) : logs.length === 0 ? (
        <EmptyState icon={ScrollText} title={t("empty")} />
      ) : (
        <DataTable
          columns={columns}
          data={logs}
          emptyMessage={t("emptyTable")}
        />
      )}
    </div>
  );
}
