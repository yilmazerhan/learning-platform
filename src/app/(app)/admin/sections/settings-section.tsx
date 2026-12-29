"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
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
  deleteJson,
  getJson,
  postJson,
  putJson,
  sendFile,
} from "@/lib/api-client";
import { TlsCertificateSection } from "./tls-certificate-section";

/**
 * Administration -> Ayarlar. Five tabs: platform name, logo, SSL
 * certificate, SMTP and the quiz attempt default. Anyone with SETTINGS_VIEW sees the page; only
 * SETTINGS_EDIT holders get working controls (the API enforces it either
 * way).
 */
export function SettingsSection({ canEdit }: { canEdit: boolean }) {
  const t = useTranslations("adminSettings");
  return (
    <div className="space-y-4">
      <h2 className="text-lg font-semibold">{t("title")}</h2>
      <Tabs defaultValue="general">
        <TabsList>
          <TabsTrigger value="general">{t("tabGeneral")}</TabsTrigger>
          <TabsTrigger value="logo">{t("tabLogo")}</TabsTrigger>
          <TabsTrigger value="ssl">{t("tabSsl")}</TabsTrigger>
          <TabsTrigger value="email">{t("tabEmail")}</TabsTrigger>
          <TabsTrigger value="quiz">{t("tabQuiz")}</TabsTrigger>
          <TabsTrigger value="certificate">{t("tabCertificate")}</TabsTrigger>
          <TabsTrigger value="privacy">{t("tabPrivacy")}</TabsTrigger>
        </TabsList>
        <TabsContent value="general">
          <GeneralTab canEdit={canEdit} />
        </TabsContent>
        <TabsContent value="logo">
          <LogoTab canEdit={canEdit} />
        </TabsContent>
        <TabsContent value="ssl">
          <TlsCertificateSection />
        </TabsContent>
        <TabsContent value="email">
          <EmailTab canEdit={canEdit} />
        </TabsContent>
        <TabsContent value="quiz">
          <QuizTab canEdit={canEdit} />
        </TabsContent>
        <TabsContent value="certificate">
          <CertificateTab canEdit={canEdit} />
        </TabsContent>
        <TabsContent value="privacy">
          <PrivacyTab canEdit={canEdit} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

interface Branding {
  name: string;
  logo: {
    present: boolean;
    width: number | null;
    height: number | null;
    version: string | null;
  };
  favicon: { present: boolean; version: string | null };
}

function useBranding() {
  const t = useTranslations("adminSettings");
  const [data, setData] = useState<Branding | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    setError(null);
    try {
      setData(await getJson<Branding>("/api/v1/admin/branding"));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("genericError"));
    }
  }, [t]);
  useEffect(() => {
    load();
  }, [load]);
  return { data, error, reload: load };
}

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof ApiError ? err.message : fallback;
}

function GeneralTab({ canEdit }: { canEdit: boolean }) {
  const t = useTranslations("adminSettings");
  const { toast } = useToast();
  const router = useRouter();
  const { data, error, reload } = useBranding();
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (data) setName(data.name);
  }, [data]);

  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!data)
    return <p className="text-muted-foreground text-sm">{t("loading")}</p>;

  async function save() {
    setSaving(true);
    try {
      await putJson(
        "/api/v1/admin/branding",
        { name },
        { csrfCookieName: CSRF_COOKIE_NAME },
      );
      toast({ title: t("general.saved") });
      await reload();
      router.refresh(); // the header is a server component
    } catch (err) {
      toast({
        title: errorMessage(err, t("general.saveFailed")),
        variant: "destructive",
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t("general.title")}</CardTitle>
      </CardHeader>
      <CardContent className="max-w-md space-y-3">
        <div className="space-y-1.5">
          <Label htmlFor="platform-name">{t("general.name")}</Label>
          <Input
            id="platform-name"
            value={name}
            maxLength={60}
            disabled={!canEdit}
            onChange={(e) => setName(e.target.value)}
          />
          <p className="text-muted-foreground text-xs">{t("general.hint")}</p>
        </div>
        {canEdit && (
          <Button
            onClick={save}
            disabled={saving || !name.trim() || name === data.name}
          >
            {t("save")}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}

function LogoTab({ canEdit }: { canEdit: boolean }) {
  const t = useTranslations("adminSettings");
  const { toast } = useToast();
  const router = useRouter();
  const { data, error, reload } = useBranding();
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!data)
    return <p className="text-muted-foreground text-sm">{t("loading")}</p>;

  async function upload(file: File) {
    setBusy(true);
    try {
      await sendFile("/api/v1/admin/branding/logo", "PUT", file, {
        csrfCookieName: CSRF_COOKIE_NAME,
      });
      toast({ title: t("logo.updated") });
      await reload();
      router.refresh();
    } catch (err) {
      toast({
        title: errorMessage(err, t("logo.uploadFailed")),
        variant: "destructive",
      });
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  async function remove() {
    setBusy(true);
    try {
      await deleteJson("/api/v1/admin/branding/logo", {
        csrfCookieName: CSRF_COOKIE_NAME,
      });
      toast({ title: t("logo.removed") });
      await reload();
      router.refresh();
    } catch (err) {
      toast({
        title: errorMessage(err, t("logo.removeFailed")),
        variant: "destructive",
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t("logo.title")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="bg-muted flex h-28 w-64 items-center justify-center rounded-md border">
            {data.logo.present ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={`/api/v1/branding/logo?v=${data.logo.version}`}
                alt={t("logo.alt", { name: data.name })}
                className="max-h-24 max-w-56 object-contain"
              />
            ) : (
              <span className="text-muted-foreground text-sm">
                {t("logo.none")}
              </span>
            )}
          </div>
          <p className="text-muted-foreground text-xs">{t("logo.hint")}</p>
          {canEdit && (
            <div className="flex flex-wrap gap-2">
              <input
                ref={inputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="sr-only"
                id="logo-file"
                aria-label={t("logo.fileLabel")}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void upload(file);
                }}
              />
              <Button
                type="button"
                disabled={busy}
                onClick={() => inputRef.current?.click()}
              >
                {data.logo.present ? t("logo.change") : t("logo.upload")}
              </Button>
              {data.logo.present && (
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={remove}
                >
                  {t("logo.remove")}
                </Button>
              )}
            </div>
          )}
        </CardContent>
      </Card>
      <FaviconCard canEdit={canEdit} favicon={data.favicon} reload={reload} />
    </div>
  );
}

/** The browser tab icon, next to the logo. */
function FaviconCard({
  canEdit,
  favicon,
  reload,
}: {
  canEdit: boolean;
  favicon: { present: boolean; version: string | null };
  reload: () => Promise<void>;
}) {
  const t = useTranslations("adminSettings");
  const { toast } = useToast();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  async function upload(file: File) {
    setBusy(true);
    try {
      await sendFile("/api/v1/admin/branding/favicon", "PUT", file, {
        csrfCookieName: CSRF_COOKIE_NAME,
      });
      toast({ title: t("favicon.updated") });
      await reload();
      router.refresh();
    } catch (err) {
      toast({
        title: errorMessage(err, t("favicon.uploadFailed")),
        variant: "destructive",
      });
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  async function remove() {
    setBusy(true);
    try {
      await deleteJson("/api/v1/admin/branding/favicon", {
        csrfCookieName: CSRF_COOKIE_NAME,
      });
      toast({ title: t("favicon.removed") });
      await reload();
      router.refresh();
    } catch (err) {
      toast({
        title: errorMessage(err, t("favicon.removeFailed")),
        variant: "destructive",
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t("favicon.title")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-center gap-4">
          <div className="bg-muted flex size-14 items-center justify-center rounded-md border">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={`/favicon.ico?v=${favicon.version ?? "default"}`}
              alt={t("favicon.alt")}
              className="size-8 object-contain"
            />
          </div>
          {!favicon.present && (
            <span className="text-muted-foreground text-sm">
              {t("favicon.none")}
            </span>
          )}
        </div>
        <p className="text-muted-foreground text-xs">{t("favicon.hint")}</p>
        {canEdit && (
          <div className="flex flex-wrap gap-2">
            <input
              ref={inputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/x-icon,image/vnd.microsoft.icon,.ico"
              className="sr-only"
              id="favicon-file"
              aria-label={t("favicon.fileLabel")}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void upload(file);
              }}
            />
            <Button
              type="button"
              disabled={busy}
              onClick={() => inputRef.current?.click()}
            >
              {favicon.present ? t("favicon.change") : t("favicon.upload")}
            </Button>
            {favicon.present && (
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => void remove()}
              >
                {t("favicon.remove")}
              </Button>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

interface SmtpDto {
  enabled: boolean;
  host: string;
  port: number;
  security: "NONE" | "STARTTLS" | "TLS";
  username: string | null;
  hasPassword: boolean;
  fromAddress: string;
  replyTo: string | null;
}

function EmailTab({ canEdit }: { canEdit: boolean }) {
  const t = useTranslations("adminSettings");
  const { toast } = useToast();
  const [stored, setStored] = useState<SmtpDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState<SmtpDto | null>(null);
  const [password, setPassword] = useState("");
  const [clearPassword, setClearPassword] = useState(false);
  const [testTo, setTestTo] = useState("");
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const data = await getJson<SmtpDto>("/api/v1/admin/email/settings");
      setStored(data);
      setForm(data);
      setPassword("");
      setClearPassword(false);
    } catch (err) {
      setError(errorMessage(err, t("genericError")));
    }
  }, [t]);
  useEffect(() => {
    load();
  }, [load]);

  if (error) return <ErrorState message={error} onRetry={load} />;
  if (!form || !stored)
    return <p className="text-muted-foreground text-sm">{t("loading")}</p>;

  function body() {
    const f = form as SmtpDto;
    return {
      enabled: f.enabled,
      host: f.host,
      port: f.port,
      security: f.security,
      username: f.username?.trim() ? f.username : null,
      ...(password ? { password } : {}),
      ...(clearPassword && !password ? { clearPassword: true } : {}),
      fromAddress: f.fromAddress,
      replyTo: f.replyTo?.trim() ? f.replyTo : null,
    };
  }

  function update<K extends keyof SmtpDto>(key: K, value: SmtpDto[K]) {
    setForm((f) => (f ? { ...f, [key]: value } : f));
  }

  async function save() {
    setSaving(true);
    try {
      await putJson("/api/v1/admin/email/settings", body(), {
        csrfCookieName: CSRF_COOKIE_NAME,
      });
      toast({ title: t("email.saved") });
      await load();
    } catch (err) {
      const detail =
        err instanceof ApiError && err.details?.[0]
          ? `${err.details[0].message}`
          : errorMessage(err, t("email.saveFailed"));
      toast({ title: detail, variant: "destructive" });
    } finally {
      setSaving(false);
    }
  }

  async function sendTest() {
    setTesting(true);
    setTestResult(null);
    try {
      const result = await postJson<{ success: boolean; message: string }>(
        "/api/v1/admin/email/test",
        { to: testTo, settings: body() },
        { csrfCookieName: CSRF_COOKIE_NAME },
      );
      setTestResult({ ok: result.success, message: result.message });
    } catch (err) {
      setTestResult({
        ok: false,
        // A changed server needs the password typed again: show that reason.
        message:
          err instanceof ApiError && err.details?.[0]
            ? err.details[0].message
            : errorMessage(err, t("email.testFailed")),
      });
    } finally {
      setTesting(false);
    }
  }

  const disabled = !canEdit;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t("email.title")}</CardTitle>
      </CardHeader>
      <CardContent className="max-w-xl space-y-4">
        <div className="flex items-center justify-between">
          <Label htmlFor="smtp-enabled" className="font-normal">
            {t("email.enabled")}
          </Label>
          <Switch
            id="smtp-enabled"
            checked={form.enabled}
            disabled={disabled}
            onCheckedChange={(v) => update("enabled", v)}
          />
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="smtp-host">{t("email.host")}</Label>
            <Input
              id="smtp-host"
              value={form.host}
              disabled={disabled}
              onChange={(e) => update("host", e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="smtp-port">{t("email.port")}</Label>
            <Input
              id="smtp-port"
              type="number"
              min={1}
              max={65535}
              value={form.port}
              disabled={disabled}
              onChange={(e) => update("port", Number(e.target.value))}
            />
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="smtp-security">{t("email.security")}</Label>
          <Select
            value={form.security}
            disabled={disabled}
            onValueChange={(v) => update("security", v as SmtpDto["security"])}
          >
            <SelectTrigger id="smtp-security">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="STARTTLS">STARTTLS</SelectItem>
              <SelectItem value="TLS">TLS (SSL)</SelectItem>
              <SelectItem value="NONE">{t("email.securityNone")}</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="smtp-username">{t("email.username")}</Label>
            <Input
              id="smtp-username"
              autoComplete="off"
              value={form.username ?? ""}
              disabled={disabled}
              onChange={(e) => update("username", e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="smtp-password">{t("email.password")}</Label>
            <Input
              id="smtp-password"
              type="password"
              autoComplete="new-password"
              value={password}
              placeholder={
                stored.hasPassword && !clearPassword
                  ? t("email.passwordStored")
                  : ""
              }
              disabled={disabled}
              onChange={(e) => setPassword(e.target.value)}
            />
            {stored.hasPassword && (
              <label className="flex items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={clearPassword}
                  disabled={disabled}
                  onChange={(e) => setClearPassword(e.target.checked)}
                />
                {t("email.clearPassword")}
              </label>
            )}
          </div>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="smtp-from">{t("email.from")}</Label>
            <Input
              id="smtp-from"
              value={form.fromAddress}
              placeholder={t("email.fromPlaceholder")}
              disabled={disabled}
              onChange={(e) => update("fromAddress", e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="smtp-reply">{t("email.replyTo")}</Label>
            <Input
              id="smtp-reply"
              value={form.replyTo ?? ""}
              disabled={disabled}
              onChange={(e) => update("replyTo", e.target.value)}
            />
          </div>
        </div>
        {canEdit && (
          <>
            <Button onClick={save} disabled={saving}>
              {t("save")}
            </Button>
            <div className="space-y-2 border-t pt-4">
              <Label htmlFor="smtp-test-to">{t("email.testLabel")}</Label>
              <div className="flex gap-2">
                <Input
                  id="smtp-test-to"
                  type="email"
                  value={testTo}
                  placeholder={t("email.testPlaceholder")}
                  onChange={(e) => setTestTo(e.target.value)}
                />
                <Button
                  type="button"
                  variant="outline"
                  onClick={sendTest}
                  disabled={testing || !testTo}
                >
                  {testing ? t("email.sending") : t("email.send")}
                </Button>
              </div>
              <p className="text-muted-foreground text-xs">
                {t("email.testHint")}
              </p>
              {testResult && (
                <p
                  role="status"
                  className={
                    testResult.ok
                      ? "text-sm text-green-700"
                      : "text-destructive text-sm"
                  }
                >
                  {testResult.message}
                </p>
              )}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

function QuizTab({ canEdit }: { canEdit: boolean }) {
  const t = useTranslations("adminSettings");
  const { toast } = useToast();
  const [value, setValue] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    getJson<{ maxAttempts: number }>("/api/v1/admin/quiz-settings")
      .then((d) => setValue(String(d.maxAttempts)))
      .catch(() => setValue("3"));
  }, []);

  async function save() {
    setSaving(true);
    try {
      await putJson(
        "/api/v1/admin/quiz-settings",
        { maxAttempts: Number(value) },
        { csrfCookieName: CSRF_COOKIE_NAME },
      );
      toast({ title: t("quiz.saved") });
    } catch (err) {
      toast({
        title: errorMessage(err, t("saveFailed")),
        variant: "destructive",
      });
    } finally {
      setSaving(false);
    }
  }

  if (value === null)
    return <p className="text-muted-foreground text-sm">{t("loading")}</p>;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t("quiz.title")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="space-y-1">
          <Label htmlFor="quiz-attempts">{t("quiz.defaultAttempts")}</Label>
          <Input
            id="quiz-attempts"
            type="number"
            min={1}
            max={20}
            className="w-24"
            value={value}
            disabled={!canEdit}
            onChange={(e) => setValue(e.target.value)}
          />
          <p className="text-muted-foreground text-xs">{t("quiz.hint")}</p>
        </div>
        {canEdit && (
          <Button disabled={saving} onClick={() => void save()}>
            {t("save")}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}

interface CertTemplate {
  heading: string;
  body: string;
  signerName: string;
  signerTitle: string;
}

function CertificateTab({ canEdit }: { canEdit: boolean }) {
  const t = useTranslations("adminSettings");
  const { toast } = useToast();
  const [tpl, setTpl] = useState<CertTemplate | null>(null);

  useEffect(() => {
    getJson<CertTemplate>("/api/v1/admin/certificate-template")
      .then(setTpl)
      .catch(() => undefined);
  }, []);

  async function save() {
    try {
      await putJson("/api/v1/admin/certificate-template", tpl, {
        csrfCookieName: CSRF_COOKIE_NAME,
      });
      toast({ title: t("certificate.saved") });
    } catch (err) {
      toast({
        title: errorMessage(err, t("saveFailed")),
        variant: "destructive",
      });
    }
  }

  if (!tpl)
    return <p className="text-muted-foreground text-sm">{t("loading")}</p>;
  const field = (key: keyof CertTemplate, label: string, hint?: string) => (
    <div className="space-y-1">
      <Label htmlFor={`cert-${key}`}>{label}</Label>
      <Input
        id={`cert-${key}`}
        value={tpl[key]}
        disabled={!canEdit}
        onChange={(e) => setTpl({ ...tpl, [key]: e.target.value })}
      />
      {hint && <p className="text-muted-foreground text-xs">{hint}</p>}
    </div>
  );
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t("certificate.title")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {field("heading", t("certificate.heading"))}
        {field("body", t("certificate.body"), t("certificate.bodyHint"))}
        {field("signerName", t("certificate.signerName"))}
        {field("signerTitle", t("certificate.signerTitle"))}
        {canEdit && <Button onClick={() => void save()}>{t("save")}</Button>}
        <BackgroundPicker canEdit={canEdit} />
      </CardContent>
    </Card>
  );
}

interface BackgroundInfo {
  present: boolean;
  width: number | null;
  height: number | null;
}

/** Uploads the PDF page drawn behind every certificate (borders, artwork). */
function BackgroundPicker({ canEdit }: { canEdit: boolean }) {
  const t = useTranslations("adminSettings");
  const { toast } = useToast();
  const [info, setInfo] = useState<BackgroundInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    getJson<BackgroundInfo>("/api/v1/admin/certificate-template/background")
      .then(setInfo)
      .catch(() => undefined);
  }, []);

  async function upload(file: File) {
    setBusy(true);
    try {
      setInfo(
        await sendFile<BackgroundInfo>(
          "/api/v1/admin/certificate-template/background",
          "PUT",
          file,
          { csrfCookieName: CSRF_COOKIE_NAME },
        ),
      );
      toast({ title: t("background.updated") });
    } catch (err) {
      toast({
        title: errorMessage(err, t("background.uploadFailed")),
        variant: "destructive",
      });
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  async function remove() {
    setBusy(true);
    try {
      await deleteJson("/api/v1/admin/certificate-template/background", {
        csrfCookieName: CSRF_COOKIE_NAME,
      });
      setInfo({ present: false, width: null, height: null });
      toast({ title: t("background.removed") });
    } catch (err) {
      toast({
        title: errorMessage(err, t("background.removeFailed")),
        variant: "destructive",
      });
    } finally {
      setBusy(false);
    }
  }

  if (!info) return null;
  return (
    <div className="space-y-2 border-t pt-4">
      <h3 className="text-sm font-semibold">{t("background.title")}</h3>
      <p className="text-muted-foreground text-xs">{t("background.help")}</p>
      <p className="text-sm">
        {info.present
          ? t("background.loaded", {
              width: info.width ?? 0,
              height: info.height ?? 0,
            })
          : t("background.notLoaded")}
      </p>
      <div className="flex flex-wrap gap-2">
        {canEdit && (
          <>
            <input
              ref={inputRef}
              type="file"
              accept="application/pdf"
              className="sr-only"
              id="cert-background-file"
              aria-label={t("background.fileLabel")}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void upload(file);
              }}
            />
            <Button
              type="button"
              disabled={busy}
              onClick={() => inputRef.current?.click()}
            >
              {info.present ? t("background.change") : t("background.upload")}
            </Button>
            {info.present && (
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => void remove()}
              >
                {t("background.remove")}
              </Button>
            )}
          </>
        )}
        <Button variant="outline" asChild>
          <a href="/api/v1/admin/certificate-template/preview" download>
            {t("background.sample")}
          </a>
        </Button>
      </div>
    </div>
  );
}

function PrivacyTab({ canEdit }: { canEdit: boolean }) {
  const t = useTranslations("adminSettings");
  const { toast } = useToast();
  const [text, setText] = useState<string | null>(null);
  const [version, setVersion] = useState(1);
  const [newVersion, setNewVersion] = useState(false);

  useEffect(() => {
    getJson<{ text: string; version: number }>("/api/v1/admin/privacy-notice")
      .then((n) => {
        setText(n.text);
        setVersion(n.version);
      })
      .catch(() => undefined);
  }, []);

  async function save() {
    try {
      const n = await putJson<{ version: number }>(
        "/api/v1/admin/privacy-notice",
        { text, newVersion },
        { csrfCookieName: CSRF_COOKIE_NAME },
      );
      setVersion(n.version);
      setNewVersion(false);
      toast({ title: t("privacy.saved") });
    } catch (err) {
      toast({
        title: errorMessage(err, t("saveFailed")),
        variant: "destructive",
      });
    }
  }

  if (text === null)
    return <p className="text-muted-foreground text-sm">{t("loading")}</p>;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">
          {t("privacy.title", { version })}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="space-y-1">
          <Label htmlFor="privacy-text">{t("privacy.text")}</Label>
          <textarea
            id="privacy-text"
            className="border-input bg-background min-h-40 w-full rounded-md border px-3 py-2 text-sm"
            value={text}
            disabled={!canEdit}
            maxLength={5000}
            onChange={(e) => setText(e.target.value)}
          />
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={newVersion}
            disabled={!canEdit}
            onChange={(e) => setNewVersion(e.target.checked)}
          />
          {t("privacy.newVersion")}
        </label>
        {canEdit && <Button onClick={() => void save()}>{t("save")}</Button>}
      </CardContent>
    </Card>
  );
}
