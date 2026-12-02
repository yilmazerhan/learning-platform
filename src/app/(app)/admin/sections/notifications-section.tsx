"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Bell } from "lucide-react";
import { EmptyState } from "@/components/app/empty-state";
import { ErrorState } from "@/components/app/error-state";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ApiError, getJson } from "@/lib/api-client";

interface VolumeRow {
  type: string;
  total: number;
  unread: number;
}

const TYPES = new Set([
  "ASSIGNMENT_CREATED",
  "ASSIGNMENT_DUE_SOON",
  "ASSIGNMENT_OVERDUE",
  "ASSIGNMENT_CANCELLED",
  "COURSE_REVIEW_REQUESTED",
  "COURSE_APPROVED",
  "COURSE_CHANGES_REQUESTED",
  "CERTIFICATE_ISSUED",
]);

/** Read-only volume-by-type summary — per-user preferences remain the self-service /notifications page. */
export function NotificationsSection() {
  const t = useTranslations("adminNotifications");
  const tc = useTranslations("common");
  const [rows, setRows] = useState<VolumeRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setError(null);
    try {
      const data = await getJson<VolumeRow[]>(
        "/api/v1/admin/notifications-summary",
      );
      setRows(data);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : tc("genericError"));
    }
  }

  const typeLabel = (type: string) =>
    TYPES.has(type) ? t(`types.${type}`) : type;

  useEffect(() => {
    load();
  }, []);

  if (error) return <ErrorState message={error} onRetry={load} />;
  if (!rows)
    return <p className="text-muted-foreground text-sm">{tc("loading")}</p>;

  return (
    <div className="space-y-4">
      <h2 className="text-lg font-semibold">{t("title")}</h2>
      {rows.length === 0 ? (
        <EmptyState icon={Bell} title={t("empty")} />
      ) : (
        <div className="rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("type")}</TableHead>
                <TableHead>{t("total")}</TableHead>
                <TableHead>{t("unread")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.type}>
                  <TableCell>{typeLabel(row.type)}</TableCell>
                  <TableCell>{row.total}</TableCell>
                  <TableCell>{row.unread}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}
