"use client";

import { useCallback, useEffect, useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ErrorState } from "@/components/app/error-state";
import { useToast } from "@/hooks/use-toast";
import {
  ApiError,
  CSRF_COOKIE_NAME,
  getJson,
  postJson,
  putJson,
} from "@/lib/api-client";

/**
 * Administration -> Dizin ve giriş. The AD/LDAP connection, the three
 * login methods, and the sync (preview, run, history). The bind password
 * is write-only: the API only ever says whether one is stored.
 */
export function DirectorySection({ canEdit }: { canEdit: boolean }) {
  const t = useTranslations("adminDirectory");
  return (
    <div className="space-y-4">
      <h2 className="text-lg font-semibold">{t("title")}</h2>
      <Tabs defaultValue="methods">
        <TabsList>
          <TabsTrigger value="methods">{t("tabMethods")}</TabsTrigger>
          <TabsTrigger value="connection">{t("tabConnection")}</TabsTrigger>
          <TabsTrigger value="sync">{t("tabSync")}</TabsTrigger>
        </TabsList>
        <TabsContent value="methods">
          <MethodsTab canEdit={canEdit} />
        </TabsContent>
        <TabsContent value="connection">
          <ConnectionTab canEdit={canEdit} />
        </TabsContent>
        <TabsContent value="sync">
          <SyncTab canEdit={canEdit} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function message(err: unknown, fallback: string) {
  return err instanceof ApiError ? err.message : fallback;
}

// ---------------------------------------------------------------- methods

interface MethodsDto {
  local: { enabled: boolean; available: boolean };
  ldap: { enabled: boolean; available: boolean };
  saml: { enabled: boolean; available: boolean };
}

const METHOD_INFO = [
  { key: "local" as const, method: "LOCAL" },
  { key: "ldap" as const, method: "LDAP" },
  { key: "saml" as const, method: "SAML" },
];

function MethodsTab({ canEdit }: { canEdit: boolean }) {
  const t = useTranslations("adminDirectory");
  const { toast } = useToast();
  const [data, setData] = useState<MethodsDto | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setData(await getJson<MethodsDto>("/api/v1/admin/auth-methods"));
    } catch (err) {
      setError(message(err, t("genericError")));
    }
  }, [t]);
  useEffect(() => {
    load();
  }, [load]);

  if (error) return <ErrorState message={error} onRetry={load} />;
  if (!data)
    return <p className="text-muted-foreground text-sm">{t("loading")}</p>;

  async function toggle(method: string, enabled: boolean) {
    try {
      setData(
        await putJson<MethodsDto>(
          "/api/v1/admin/auth-methods",
          { method, enabled },
          { csrfCookieName: CSRF_COOKIE_NAME },
        ),
      );
    } catch (err) {
      toast({
        title: message(err, t("methods.toggleFailed")),
        variant: "destructive",
      });
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t("methods.title")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {METHOD_INFO.map((m) => {
          const state = data[m.key];
          return (
            <div key={m.key} className="flex items-start justify-between gap-4">
              <div className="space-y-0.5">
                <Label htmlFor={`method-${m.key}`} className="font-medium">
                  {t(`methods.${m.key}.title`)}
                </Label>
                <p className="text-muted-foreground text-sm">
                  {t(`methods.${m.key}.text`)}
                </p>
                {!state.available && m.key !== "local" && (
                  <p className="text-sm text-amber-700">
                    {t(`methods.${m.key}.unavailable`)}
                  </p>
                )}
              </div>
              <Switch
                id={`method-${m.key}`}
                checked={state.enabled}
                disabled={!canEdit}
                onCheckedChange={(v) => toggle(m.method, v)}
              />
            </div>
          );
        })}
        <p className="text-muted-foreground text-xs">{t("methods.note")}</p>
      </CardContent>
    </Card>
  );
}

// ------------------------------------------------------------- connection

interface AttributeMap {
  userId: string;
  userIdIsBinaryGuid: boolean;
  username: string;
  email: string;
  firstName: string;
  lastName: string;
  displayName: string;
  jobTitle: string;
  department: string;
  manager: string;
  groupId: string;
  groupIdIsBinaryGuid: boolean;
  groupName: string;
  groupDescription: string;
  groupMemberDns: string[];
  groupMemberUids: string;
}

interface ConnectionDto {
  enabled: boolean;
  type: "AD" | "LDAP";
  url: string;
  startTls: boolean;
  caCertificate: string | null;
  bindDn: string;
  hasBindPassword: boolean;
  userBase: string;
  userFilter: string;
  groupBase: string;
  groupFilter: string;
  attributeMap: AttributeMap;
  nestedGroups: boolean;
  syncIntervalMinutes: number;
}

// Mirrors AD_PRESET / LDAP_PRESET in src/modules/directory/types.ts (a client
// component cannot import that server module).
const PRESETS: Record<
  "AD" | "LDAP",
  Pick<
    ConnectionDto,
    "userFilter" | "groupFilter" | "attributeMap" | "nestedGroups"
  >
> = {
  AD: {
    userFilter:
      "(&(objectCategory=person)(objectClass=user)(!(userAccountControl:1.2.840.113556.1.4.803:=2)))",
    groupFilter: "(objectClass=group)",
    nestedGroups: true,
    attributeMap: {
      userId: "objectGUID",
      userIdIsBinaryGuid: true,
      username: "sAMAccountName",
      email: "mail",
      firstName: "givenName",
      lastName: "sn",
      displayName: "displayName",
      jobTitle: "title",
      department: "department",
      manager: "manager",
      groupId: "objectGUID",
      groupIdIsBinaryGuid: true,
      groupName: "cn",
      groupDescription: "description",
      groupMemberDns: ["member"],
      groupMemberUids: "",
    },
  },
  LDAP: {
    userFilter: "(objectClass=inetOrgPerson)",
    groupFilter:
      "(|(objectClass=groupOfNames)(objectClass=groupOfUniqueNames)(objectClass=posixGroup))",
    nestedGroups: true,
    attributeMap: {
      userId: "entryUUID",
      userIdIsBinaryGuid: false,
      username: "uid",
      email: "mail",
      firstName: "givenName",
      lastName: "sn",
      displayName: "cn",
      jobTitle: "title",
      department: "departmentNumber",
      manager: "manager",
      groupId: "entryUUID",
      groupIdIsBinaryGuid: false,
      groupName: "cn",
      groupDescription: "description",
      groupMemberDns: ["member", "uniqueMember"],
      groupMemberUids: "memberUid",
    },
  },
};

interface TestResult {
  ok: boolean;
  message: string;
  sampleUsers?: string[];
  warnings?: string[];
}

function ConnectionTab({ canEdit }: { canEdit: boolean }) {
  const t = useTranslations("adminDirectory");
  const { toast } = useToast();
  const [stored, setStored] = useState<ConnectionDto | null>(null);
  const [form, setForm] = useState<ConnectionDto | null>(null);
  const [mapText, setMapText] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<TestResult | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const data = await getJson<ConnectionDto>(
        "/api/v1/admin/directory/connection",
      );
      setStored(data);
      setForm(data);
      setMapText(JSON.stringify(data.attributeMap, null, 2));
      setPassword("");
    } catch (err) {
      setError(message(err, t("genericError")));
    }
  }, [t]);
  useEffect(() => {
    load();
  }, [load]);

  if (error) return <ErrorState message={error} onRetry={load} />;
  if (!form || !stored)
    return <p className="text-muted-foreground text-sm">{t("loading")}</p>;

  function set<K extends keyof ConnectionDto>(key: K, value: ConnectionDto[K]) {
    setForm((f) => (f ? { ...f, [key]: value } : f));
  }

  function applyPreset(type: "AD" | "LDAP") {
    const preset = PRESETS[type];
    setForm((f) => (f ? { ...f, type, ...preset } : f));
    setMapText(JSON.stringify(preset.attributeMap, null, 2));
  }

  function body() {
    const f = form as ConnectionDto;
    let attributeMap: unknown = f.attributeMap;
    try {
      attributeMap = JSON.parse(mapText);
    } catch {
      throw new Error(t("connection.invalidMap"));
    }
    return {
      enabled: f.enabled,
      type: f.type,
      url: f.url,
      startTls: f.startTls,
      caCertificate: f.caCertificate?.trim() ? f.caCertificate : null,
      bindDn: f.bindDn,
      ...(password ? { bindPassword: password } : {}),
      userBase: f.userBase,
      userFilter: f.userFilter,
      groupBase: f.groupBase,
      groupFilter: f.groupFilter,
      attributeMap,
      nestedGroups: f.nestedGroups,
      syncIntervalMinutes: f.syncIntervalMinutes,
    };
  }

  async function save() {
    setSaving(true);
    try {
      await putJson("/api/v1/admin/directory/connection", body(), {
        csrfCookieName: CSRF_COOKIE_NAME,
      });
      toast({ title: t("connection.saved") });
      await load();
    } catch (err) {
      const detail =
        err instanceof ApiError && err.details?.[0]
          ? err.details[0].message
          : message(err, t("connection.saveFailed"));
      toast({ title: detail, variant: "destructive" });
    } finally {
      setSaving(false);
    }
  }

  async function test() {
    setTesting(true);
    setResult(null);
    try {
      setResult(
        await postJson<TestResult>(
          "/api/v1/admin/directory/test",
          { settings: body() },
          { csrfCookieName: CSRF_COOKIE_NAME },
        ),
      );
    } catch (err) {
      setResult({
        ok: false,
        // A changed server needs the password typed again: show that reason.
        message:
          err instanceof ApiError && err.details?.[0]
            ? err.details[0].message
            : message(err, t("connection.testFailed")),
      });
    } finally {
      setTesting(false);
    }
  }

  const disabled = !canEdit;
  const field = (
    id: string,
    label: string,
    value: string,
    onChange: (v: string) => void,
    placeholder = "",
  ) => (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        value={value}
        placeholder={placeholder}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t("connection.cardTitle")}</CardTitle>
      </CardHeader>
      <CardContent className="max-w-2xl space-y-4">
        <div className="flex items-center justify-between">
          <Label htmlFor="dir-enabled" className="font-normal">
            {t("connection.enabled")}
          </Label>
          <Switch
            id="dir-enabled"
            checked={form.enabled}
            disabled={disabled}
            onCheckedChange={(v) => set("enabled", v)}
          />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="dir-type">{t("connection.serverType")}</Label>
            <Select
              value={form.type}
              disabled={disabled}
              onValueChange={(v) => applyPreset(v as "AD" | "LDAP")}
            >
              <SelectTrigger id="dir-type">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="AD">{t("connection.typeAd")}</SelectItem>
                <SelectItem value="LDAP">{t("connection.typeLdap")}</SelectItem>
              </SelectContent>
            </Select>
            <p className="text-muted-foreground text-xs">
              {t("connection.typeHint")}
            </p>
          </div>
          {field(
            "dir-url",
            t("connection.url"),
            form.url,
            (v) => set("url", v),
            t("connection.urlPlaceholder"),
          )}
        </div>
        <div className="flex items-center justify-between">
          <Label htmlFor="dir-starttls" className="font-normal">
            {t("connection.startTls")}
          </Label>
          <Switch
            id="dir-starttls"
            checked={form.startTls}
            disabled={disabled}
            onCheckedChange={(v) => set("startTls", v)}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="dir-ca">{t("connection.ca")}</Label>
          <Textarea
            id="dir-ca"
            rows={3}
            value={form.caCertificate ?? ""}
            disabled={disabled}
            placeholder={t("connection.caPlaceholder")}
            onChange={(e) => set("caCertificate", e.target.value)}
          />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          {field(
            "dir-binddn",
            t("connection.bindDn"),
            form.bindDn,
            (v) => set("bindDn", v),
            t("connection.bindDnPlaceholder"),
          )}
          <div className="space-y-1.5">
            <Label htmlFor="dir-bindpw">{t("connection.bindPassword")}</Label>
            <Input
              id="dir-bindpw"
              type="password"
              autoComplete="new-password"
              value={password}
              disabled={disabled}
              placeholder={
                stored.hasBindPassword ? t("connection.bindPasswordStored") : ""
              }
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          {field(
            "dir-userbase",
            t("connection.userBase"),
            form.userBase,
            (v) => set("userBase", v),
            t("connection.userBasePlaceholder"),
          )}
          {field(
            "dir-groupbase",
            t("connection.groupBase"),
            form.groupBase,
            (v) => set("groupBase", v),
            t("connection.groupBasePlaceholder"),
          )}
        </div>
        {field(
          "dir-userfilter",
          t("connection.userFilter"),
          form.userFilter,
          (v) => set("userFilter", v),
        )}
        {field(
          "dir-groupfilter",
          t("connection.groupFilter"),
          form.groupFilter,
          (v) => set("groupFilter", v),
        )}
        <div className="flex items-center justify-between">
          <Label htmlFor="dir-nested" className="font-normal">
            {t("connection.nested")}
          </Label>
          <Switch
            id="dir-nested"
            checked={form.nestedGroups}
            disabled={disabled}
            onCheckedChange={(v) => set("nestedGroups", v)}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="dir-interval">{t("connection.interval")}</Label>
          <Input
            id="dir-interval"
            type="number"
            min={5}
            max={1440}
            value={form.syncIntervalMinutes}
            disabled={disabled}
            onChange={(e) => set("syncIntervalMinutes", Number(e.target.value))}
          />
        </div>
        <details className="rounded-md border p-3">
          <summary className="cursor-pointer text-sm font-medium">
            {t("connection.attributeMap")}
          </summary>
          <Textarea
            aria-label={t("connection.attributeMapLabel")}
            className="mt-3 font-mono text-xs"
            rows={14}
            value={mapText}
            disabled={disabled}
            onChange={(e) => setMapText(e.target.value)}
          />
        </details>

        {canEdit && (
          <div className="flex flex-wrap gap-2">
            <Button onClick={save} disabled={saving}>
              {t("connection.save")}
            </Button>
            <Button variant="outline" onClick={test} disabled={testing}>
              {testing ? t("connection.testing") : t("connection.test")}
            </Button>
          </div>
        )}
        {result && (
          <div role="status" className="space-y-1 text-sm">
            <p className={result.ok ? "text-green-700" : "text-destructive"}>
              {result.message}
            </p>
            {result.sampleUsers && result.sampleUsers.length > 0 && (
              <p className="text-muted-foreground">
                {t("connection.sample", {
                  users: result.sampleUsers.join(", "),
                })}
              </p>
            )}
            {result.warnings && result.warnings.length > 0 && (
              <ul className="list-disc pl-5 text-amber-700">
                {result.warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

// ------------------------------------------------------------------- sync

interface Summary {
  users: {
    created: number;
    updated: number;
    linked: number;
    deactivated: number;
    reactivated: number;
    unchanged: number;
  };
  groups: {
    created: number;
    updated: number;
    deactivated: number;
    membershipsAdded: number;
    membershipsRemoved: number;
  };
  preview: { created: string[]; deactivated: string[]; reactivated: string[] };
  warnings: string[];
}

interface RunDto {
  id: string;
  startedAt: string;
  finishedAt: string | null;
  dryRun: boolean;
  trigger: string;
  status: "RUNNING" | "SUCCEEDED" | "FAILED";
  summary: Summary | null;
  error: string | null;
}

function SummaryView({ summary }: { summary: Summary }) {
  const t = useTranslations("adminDirectory");
  const u = summary.users;
  const g = summary.groups;
  return (
    <div className="space-y-2 text-sm">
      <p>
        {t("sync.usersSummary", {
          created: u.created,
          updated: u.updated,
          linked: u.linked,
          deactivated: u.deactivated,
          reactivated: u.reactivated,
          unchanged: u.unchanged,
        })}
      </p>
      <p>
        {t("sync.groupsSummary", {
          created: g.created,
          updated: g.updated,
          deactivated: g.deactivated,
          added: g.membershipsAdded,
          removed: g.membershipsRemoved,
        })}
      </p>
      {summary.preview.deactivated.length > 0 && (
        <p className="text-amber-700">
          {t("sync.willDeactivate", {
            names: summary.preview.deactivated.join(", "),
          })}
        </p>
      )}
      {summary.preview.created.length > 0 && (
        <p className="text-muted-foreground">
          {t("sync.newOnes", { names: summary.preview.created.join(", ") })}
        </p>
      )}
      {summary.warnings.length > 0 && (
        <ul className="list-disc pl-5 text-amber-700">
          {summary.warnings.slice(0, 10).map((w) => (
            <li key={w}>{w}</li>
          ))}
          {summary.warnings.length > 10 && (
            <li>
              {t("sync.moreWarnings", { count: summary.warnings.length - 10 })}
            </li>
          )}
        </ul>
      )}
    </div>
  );
}

function SyncTab({ canEdit }: { canEdit: boolean }) {
  const t = useTranslations("adminDirectory");
  const format = useFormatter();
  const { toast } = useToast();
  const [runs, setRuns] = useState<RunDto[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [latest, setLatest] = useState<RunDto | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setRuns(await getJson<RunDto[]>("/api/v1/admin/directory/runs"));
    } catch (err) {
      setError(message(err, t("genericError")));
    }
  }, [t]);
  useEffect(() => {
    load();
  }, [load]);

  async function run(dryRun: boolean) {
    setBusy(true);
    setFailure(null);
    try {
      const result = await postJson<RunDto>(
        "/api/v1/admin/directory/sync",
        { dryRun },
        { csrfCookieName: CSRF_COOKIE_NAME },
      );
      setLatest(result);
      toast({
        title: dryRun ? t("sync.previewReady") : t("sync.done"),
      });
    } catch (err) {
      setLatest(null);
      setFailure(message(err, t("sync.failed")));
    } finally {
      setBusy(false);
      await load();
    }
  }

  if (error) return <ErrorState message={error} onRetry={load} />;
  if (!runs)
    return <p className="text-muted-foreground text-sm">{t("loading")}</p>;

  return (
    <div className="space-y-4">
      {canEdit && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("sync.cardTitle")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-muted-foreground text-sm">{t("sync.help")}</p>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => run(true)}
              >
                {t("sync.preview")}
              </Button>
              <Button disabled={busy} onClick={() => run(false)}>
                {t("sync.runNow")}
              </Button>
            </div>
            {failure && (
              <p role="alert" className="text-destructive text-sm">
                {failure}
              </p>
            )}
            {latest?.summary && (
              <div className="rounded-md border p-3">
                <p className="mb-2 text-sm font-medium">
                  {latest.dryRun ? t("sync.previewResult") : t("sync.result")}
                </p>
                <SummaryView summary={latest.summary} />
              </div>
            )}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t("sync.history")}</CardTitle>
        </CardHeader>
        <CardContent>
          {runs.length === 0 ? (
            <p className="text-muted-foreground text-sm">{t("sync.noRuns")}</p>
          ) : (
            <ul className="divide-y">
              {runs.map((r) => (
                <li key={r.id} className="space-y-1 py-3 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <span>
                      {format.dateTime(new Date(r.startedAt), {
                        dateStyle: "medium",
                        timeStyle: "short",
                      })}
                    </span>
                    <Badge
                      variant={
                        r.status === "SUCCEEDED"
                          ? "success"
                          : r.status === "FAILED"
                            ? "destructive"
                            : "secondary"
                      }
                    >
                      {t(`sync.status.${r.status}`)}
                    </Badge>
                    {r.dryRun && (
                      <Badge variant="secondary">{t("sync.dryRunBadge")}</Badge>
                    )}
                    <span className="text-muted-foreground">
                      {r.trigger === "schedule"
                        ? t("sync.trigger.schedule")
                        : t("sync.trigger.manual")}
                    </span>
                  </div>
                  {r.error && <p className="text-destructive">{r.error}</p>}
                  {r.summary && <SummaryView summary={r.summary} />}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
