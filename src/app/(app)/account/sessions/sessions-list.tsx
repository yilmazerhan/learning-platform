"use client";

import { useEffect, useState } from "react";
import { formatDistanceToNow } from "date-fns";
import { useLocale, useTranslations } from "next-intl";
import { MonitorSmartphone } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { EmptyState } from "@/components/app/empty-state";
import { ErrorState } from "@/components/app/error-state";
import { ConfirmationDialog } from "@/components/app/confirmation-dialog";
import { dateFnsLocale } from "@/i18n/date-fns";
import { useToast } from "@/hooks/use-toast";
import {
  ApiError,
  CSRF_COOKIE_NAME,
  deleteJson,
  getJson,
} from "@/lib/api-client";

interface SessionRow {
  id: string;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  ipAddress: string | null;
  userAgent: string | null;
  authProvider: string;
  isCurrent: boolean;
}

export function SessionsList() {
  const t = useTranslations("account.sessions");
  const tc = useTranslations("common");
  const locale = useLocale();
  const { toast } = useToast();
  const [sessions, setSessions] = useState<SessionRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<SessionRow | null>(null);
  const [isRevoking, setIsRevoking] = useState(false);

  async function load() {
    setError(null);
    try {
      const data = await getJson<SessionRow[]>("/api/v1/auth/sessions");
      setSessions(data);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : tc("genericError"));
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function handleRevoke() {
    if (!revokeTarget) return;
    setIsRevoking(true);
    try {
      await deleteJson(`/api/v1/auth/sessions/${revokeTarget.id}`, {
        csrfCookieName: CSRF_COOKIE_NAME,
      });
      setSessions(
        (prev) => prev?.filter((s) => s.id !== revokeTarget.id) ?? null,
      );
      toast({ title: t("signedOut") });
      setRevokeTarget(null);
    } catch (err) {
      toast({
        title: err instanceof ApiError ? err.message : tc("genericError"),
        variant: "destructive",
      });
    } finally {
      setIsRevoking(false);
    }
  }

  if (error) return <ErrorState message={error} onRetry={load} />;
  if (!sessions)
    return <p className="text-muted-foreground text-sm">{tc("loading")}</p>;
  if (sessions.length === 0) {
    return <EmptyState icon={MonitorSmartphone} title={t("empty")} />;
  }

  return (
    <>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("device")}</TableHead>
            <TableHead>{t("ipAddress")}</TableHead>
            <TableHead>{t("lastActive")}</TableHead>
            <TableHead>{t("signedInVia")}</TableHead>
            <TableHead className="text-right">{tc("actions")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {sessions.map((session) => (
            <TableRow key={session.id}>
              <TableCell className="max-w-xs truncate">
                {session.userAgent ?? t("unknownDevice")}
              </TableCell>
              <TableCell>{session.ipAddress ?? "—"}</TableCell>
              <TableCell>
                {formatDistanceToNow(new Date(session.lastSeenAt), {
                  addSuffix: true,
                  locale: dateFnsLocale(locale),
                })}
                {session.isCurrent && (
                  <Badge variant="secondary" className="ml-2">
                    {t("thisDevice")}
                  </Badge>
                )}
              </TableCell>
              <TableCell>{t(`provider.${session.authProvider}`)}</TableCell>
              <TableCell className="text-right">
                {!session.isCurrent && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setRevokeTarget(session)}
                  >
                    {t("signOut")}
                  </Button>
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>

      <ConfirmationDialog
        open={revokeTarget !== null}
        onOpenChange={(open) => !open && setRevokeTarget(null)}
        title={t("confirmTitle")}
        description={t("confirmDescription")}
        confirmLabel={t("signOut")}
        variant="destructive"
        isConfirming={isRevoking}
        onConfirm={handleRevoke}
      />
    </>
  );
}
