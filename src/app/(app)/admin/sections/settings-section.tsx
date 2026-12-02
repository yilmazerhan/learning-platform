"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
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
  return (
    <div className="space-y-4">
      <h2 className="text-lg font-semibold">Ayarlar</h2>
      <Tabs defaultValue="general">
        <TabsList>
          <TabsTrigger value="general">Genel</TabsTrigger>
          <TabsTrigger value="logo">Logo</TabsTrigger>
          <TabsTrigger value="ssl">SSL sertifikası</TabsTrigger>
          <TabsTrigger value="email">E-posta</TabsTrigger>
          <TabsTrigger value="quiz">Sınav</TabsTrigger>
          <TabsTrigger value="certificate">Sertifika</TabsTrigger>
          <TabsTrigger value="privacy">Gizlilik</TabsTrigger>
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
}

function useBranding() {
  const [data, setData] = useState<Branding | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    setError(null);
    try {
      setData(await getJson<Branding>("/api/v1/admin/branding"));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Bir sorun oluştu.");
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);
  return { data, error, reload: load };
}

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof ApiError ? err.message : fallback;
}

function GeneralTab({ canEdit }: { canEdit: boolean }) {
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
    return <p className="text-muted-foreground text-sm">Yükleniyor…</p>;

  async function save() {
    setSaving(true);
    try {
      await putJson(
        "/api/v1/admin/branding",
        { name },
        { csrfCookieName: CSRF_COOKIE_NAME },
      );
      toast({ title: "Platform adı kaydedildi." });
      await reload();
      router.refresh(); // the header is a server component
    } catch (err) {
      toast({
        title: errorMessage(err, "Platform adı kaydedilemedi."),
        variant: "destructive",
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Platform adı</CardTitle>
      </CardHeader>
      <CardContent className="max-w-md space-y-3">
        <div className="space-y-1.5">
          <Label htmlFor="platform-name">Ad</Label>
          <Input
            id="platform-name"
            value={name}
            maxLength={60}
            disabled={!canEdit}
            onChange={(e) => setName(e.target.value)}
          />
          <p className="text-muted-foreground text-xs">
            Üst menüde, tarayıcı sekmesinde, giriş sayfasında, e-postalarda ve
            sertifikalarda görünür.
          </p>
        </div>
        {canEdit && (
          <Button
            onClick={save}
            disabled={saving || !name.trim() || name === data.name}
          >
            Kaydet
          </Button>
        )}
      </CardContent>
    </Card>
  );
}

function LogoTab({ canEdit }: { canEdit: boolean }) {
  const { toast } = useToast();
  const router = useRouter();
  const { data, error, reload } = useBranding();
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!data)
    return <p className="text-muted-foreground text-sm">Yükleniyor…</p>;

  async function upload(file: File) {
    setBusy(true);
    try {
      await sendFile("/api/v1/admin/branding/logo", "PUT", file, {
        csrfCookieName: CSRF_COOKIE_NAME,
      });
      toast({ title: "Logo güncellendi." });
      await reload();
      router.refresh();
    } catch (err) {
      toast({
        title: errorMessage(err, "Logo yüklenemedi."),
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
      toast({ title: "Logo kaldırıldı." });
      await reload();
      router.refresh();
    } catch (err) {
      toast({
        title: errorMessage(err, "Logo kaldırılamadı."),
        variant: "destructive",
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Logo</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="bg-muted flex h-28 w-64 items-center justify-center rounded-md border">
          {data.logo.present ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={`/api/v1/branding/logo?v=${data.logo.version}`}
              alt={`${data.name} logosu`}
              className="max-h-24 max-w-56 object-contain"
            />
          ) : (
            <span className="text-muted-foreground text-sm">
              Logo yüklenmedi; platform adı gösterilir.
            </span>
          )}
        </div>
        <p className="text-muted-foreground text-xs">
          PNG, JPEG veya WebP, en fazla 2 MB. SVG güvenlik nedeniyle kabul
          edilmez. Görsel en fazla 512 × 512 piksele küçültülür.
        </p>
        {canEdit && (
          <div className="flex flex-wrap gap-2">
            <input
              ref={inputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="sr-only"
              id="logo-file"
              aria-label="Logo dosyası seç"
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
              {data.logo.present ? "Logoyu değiştir" : "Logo yükle"}
            </Button>
            {data.logo.present && (
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={remove}
              >
                Logoyu kaldır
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
      setError(errorMessage(err, "Bir sorun oluştu."));
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  if (error) return <ErrorState message={error} onRetry={load} />;
  if (!form || !stored)
    return <p className="text-muted-foreground text-sm">Yükleniyor…</p>;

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
      toast({ title: "E-posta ayarları kaydedildi." });
      await load();
    } catch (err) {
      const detail =
        err instanceof ApiError && err.details?.[0]
          ? `${err.details[0].message}`
          : errorMessage(err, "E-posta ayarları kaydedilemedi.");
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
        message: errorMessage(err, "Test e-postası gönderilemedi."),
      });
    } finally {
      setTesting(false);
    }
  }

  const disabled = !canEdit;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">E-posta (SMTP)</CardTitle>
      </CardHeader>
      <CardContent className="max-w-xl space-y-4">
        <div className="flex items-center justify-between">
          <Label htmlFor="smtp-enabled" className="font-normal">
            E-posta gönderimi açık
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
            <Label htmlFor="smtp-host">Sunucu</Label>
            <Input
              id="smtp-host"
              value={form.host}
              disabled={disabled}
              onChange={(e) => update("host", e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="smtp-port">Port</Label>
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
          <Label htmlFor="smtp-security">Bağlantı güvenliği</Label>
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
              <SelectItem value="NONE">Yok (önerilmez)</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="smtp-username">Kullanıcı adı</Label>
            <Input
              id="smtp-username"
              autoComplete="off"
              value={form.username ?? ""}
              disabled={disabled}
              onChange={(e) => update("username", e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="smtp-password">Parola</Label>
            <Input
              id="smtp-password"
              type="password"
              autoComplete="new-password"
              value={password}
              placeholder={
                stored.hasPassword && !clearPassword
                  ? "Tanımlı — değiştirmek için yazın"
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
                Kayıtlı parolayı sil
              </label>
            )}
          </div>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="smtp-from">Gönderen adresi</Label>
            <Input
              id="smtp-from"
              value={form.fromAddress}
              placeholder="noreply@sirket.com"
              disabled={disabled}
              onChange={(e) => update("fromAddress", e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="smtp-reply">Yanıt adresi (isteğe bağlı)</Label>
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
              Kaydet
            </Button>
            <div className="space-y-2 border-t pt-4">
              <Label htmlFor="smtp-test-to">Test e-postası</Label>
              <div className="flex gap-2">
                <Input
                  id="smtp-test-to"
                  type="email"
                  value={testTo}
                  placeholder="alici@sirket.com"
                  onChange={(e) => setTestTo(e.target.value)}
                />
                <Button
                  type="button"
                  variant="outline"
                  onClick={sendTest}
                  disabled={testing || !testTo}
                >
                  {testing ? "Gönderiliyor…" : "Gönder"}
                </Button>
              </div>
              <p className="text-muted-foreground text-xs">
                Formdaki değerler kaydedilmeden denenir.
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
      toast({ title: "Deneme hakkı kaydedildi." });
    } catch (err) {
      toast({
        title: errorMessage(err, "Kaydedilemedi."),
        variant: "destructive",
      });
    } finally {
      setSaving(false);
    }
  }

  if (value === null)
    return <p className="text-muted-foreground text-sm">Yükleniyor…</p>;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Sınav deneme hakkı</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="space-y-1">
          <Label htmlFor="quiz-attempts">Varsayılan deneme sayısı</Label>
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
          <p className="text-muted-foreground text-xs">
            Hakkı biten katılımcı bölümün videolarını yeniden izler ve hakkı
            baştan başlar. Tek bir sınav için ayrı bir sayı, kurs oluşturucuda
            belirlenir.
          </p>
        </div>
        {canEdit && (
          <Button disabled={saving} onClick={() => void save()}>
            Kaydet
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
  const { toast } = useToast();
  const [t, setT] = useState<CertTemplate | null>(null);

  useEffect(() => {
    getJson<CertTemplate>("/api/v1/admin/certificate-template")
      .then(setT)
      .catch(() => undefined);
  }, []);

  async function save() {
    try {
      await putJson("/api/v1/admin/certificate-template", t, {
        csrfCookieName: CSRF_COOKIE_NAME,
      });
      toast({ title: "Sertifika şablonu kaydedildi." });
    } catch (err) {
      toast({
        title: errorMessage(err, "Kaydedilemedi."),
        variant: "destructive",
      });
    }
  }

  if (!t) return <p className="text-muted-foreground text-sm">Yükleniyor…</p>;
  const field = (key: keyof CertTemplate, label: string, hint?: string) => (
    <div className="space-y-1">
      <Label htmlFor={`cert-${key}`}>{label}</Label>
      <Input
        id={`cert-${key}`}
        value={t[key]}
        disabled={!canEdit}
        onChange={(e) => setT({ ...t, [key]: e.target.value })}
      />
      {hint && <p className="text-muted-foreground text-xs">{hint}</p>}
    </div>
  );
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Sertifika şablonu</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {field("heading", "Başlık")}
        {field(
          "body",
          "Metin",
          "{name} ve {course} yer tutucuları kişi ve eğitim adıyla değişir. Logo, Genel/Logo sekmesinden gelir.",
        )}
        {field("signerName", "İmzalayan")}
        {field("signerTitle", "İmzalayanın unvanı")}
        {canEdit && <Button onClick={() => void save()}>Kaydet</Button>}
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
      toast({ title: "Sertifika arka planı güncellendi." });
    } catch (err) {
      toast({
        title: errorMessage(err, "PDF yüklenemedi."),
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
      toast({ title: "Arka plan kaldırıldı." });
    } catch (err) {
      toast({
        title: errorMessage(err, "Kaldırılamadı."),
        variant: "destructive",
      });
    } finally {
      setBusy(false);
    }
  }

  if (!info) return null;
  return (
    <div className="space-y-2 border-t pt-4">
      <h3 className="text-sm font-semibold">Arka plan (PDF)</h3>
      <p className="text-muted-foreground text-xs">
        Kenarlık ve tasarımı PDF olarak yükleyin; ad, eğitim, tarih, numara,
        imza ve QR kodu üzerine yazılır. A4 yatay (297 × 210 mm), en fazla 5 MB.
        Yalnızca ilk sayfa kullanılır. Yerleşim: üstte logo ve başlık, ortada ad
        ve metin, sol altta tarih ve numara, alt ortada imza, sağ altta QR kod;
        bu alanları şablonda boş bırakın. Yeni şablon yalnızca bundan sonra
        verilen sertifikalara uygulanır.
      </p>
      <p className="text-sm">
        {info.present
          ? `Yüklü şablon: ${info.width} × ${info.height} pt`
          : "Şablon yüklenmedi; yerleşik kenarlık kullanılır."}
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
              aria-label="Sertifika şablonu PDF dosyası seç"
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
              {info.present ? "Şablonu değiştir" : "Şablon PDF'i yükle"}
            </Button>
            {info.present && (
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => void remove()}
              >
                Şablonu kaldır
              </Button>
            )}
          </>
        )}
        <Button variant="outline" asChild>
          <a href="/api/v1/admin/certificate-template/preview" download>
            Örnek sertifikayı indir
          </a>
        </Button>
      </div>
    </div>
  );
}

function PrivacyTab({ canEdit }: { canEdit: boolean }) {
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
      toast({ title: "Aydınlatma metni kaydedildi." });
    } catch (err) {
      toast({
        title: errorMessage(err, "Kaydedilemedi."),
        variant: "destructive",
      });
    }
  }

  if (text === null)
    return <p className="text-muted-foreground text-sm">Yükleniyor…</p>;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">
          Aydınlatma metni (sürüm {version})
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="space-y-1">
          <Label htmlFor="privacy-text">Metin</Label>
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
          Yeni sürüm olarak yayımla (herkes yeniden onaylar)
        </label>
        {canEdit && <Button onClick={() => void save()}>Kaydet</Button>}
      </CardContent>
    </Card>
  );
}
