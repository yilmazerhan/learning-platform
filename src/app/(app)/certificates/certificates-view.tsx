"use client";

import { useCallback, useEffect, useState } from "react";
import { Award } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { EmptyState } from "@/components/app/empty-state";
import { useToast } from "@/hooks/use-toast";
import {
  ApiError,
  CSRF_COOKIE_NAME,
  getJson,
  postJson,
} from "@/lib/api-client";
import { formatDate } from "@/lib/format";
import type { CertificateDto } from "@/modules/certificates";

type Row = CertificateDto & { userId?: string };

function Table({
  rows,
  mine,
  onRevoke,
}: {
  rows: Row[];
  mine: boolean;
  onRevoke?: (r: Row) => void;
}) {
  return (
    <div className="overflow-x-auto rounded-lg border">
      <table className="w-full text-sm">
        <thead className="bg-muted/50 text-left">
          <tr>
            <th className="px-3 py-2 font-medium">Eğitim</th>
            {!mine && <th className="px-3 py-2 font-medium">Kişi</th>}
            <th className="px-3 py-2 font-medium">Numara</th>
            <th className="px-3 py-2 font-medium">Tarih</th>
            <th className="px-3 py-2 font-medium">Durum</th>
            <th className="px-3 py-2">
              <span className="sr-only">İşlemler</span>
            </th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map((r) => (
            <tr key={r.id}>
              <td className="px-3 py-2">{r.courseTitle}</td>
              {!mine && <td className="px-3 py-2">{r.recipientName}</td>}
              <td className="px-3 py-2 font-mono text-xs">{r.number}</td>
              <td className="px-3 py-2">{formatDate(r.issuedAt)}</td>
              <td className="px-3 py-2">
                {r.revoked ? (
                  <Badge variant="destructive">İptal edildi</Badge>
                ) : r.ready ? (
                  <Badge variant="success">Geçerli</Badge>
                ) : (
                  <Badge variant="outline">Hazırlanıyor</Badge>
                )}
              </td>
              <td className="px-3 py-2 text-right">
                {mine && r.ready && !r.revoked && (
                  <Button asChild size="sm" variant="outline">
                    <a
                      href={`/api/v1/certificates/${r.id}/download`}
                      aria-label={`${r.courseTitle} sertifikasını indir`}
                    >
                      PDF indir
                    </a>
                  </Button>
                )}
                {!mine && onRevoke && !r.revoked && (
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`${r.number} sertifikasını iptal et`}
                    onClick={() => onRevoke(r)}
                  >
                    İptal et
                  </Button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function CertificatesView({
  canSeeRegister,
  canRevoke,
}: {
  canSeeRegister: boolean;
  canRevoke: boolean;
}) {
  const { toast } = useToast();
  const [mine, setMine] = useState<Row[] | null>(null);
  const [register, setRegister] = useState<Row[]>([]);
  const [revoking, setRevoking] = useState<Row | null>(null);
  const [reason, setReason] = useState("");
  const [number, setNumber] = useState("");

  const load = useCallback(async () => {
    setMine(await getJson<Row[]>("/api/v1/certificates/mine"));
    if (canSeeRegister)
      setRegister(await getJson<Row[]>("/api/v1/certificates"));
  }, [canSeeRegister]);
  useEffect(() => {
    void load();
  }, [load]);

  async function revoke() {
    if (!revoking) return;
    try {
      await postJson(
        `/api/v1/certificates/${revoking.id}/revoke`,
        { reason },
        { csrfCookieName: CSRF_COOKIE_NAME },
      );
      toast({ title: "Sertifika iptal edildi." });
      setRevoking(null);
      setReason("");
      await load();
    } catch (err) {
      toast({
        title: err instanceof ApiError ? err.message : "İptal edilemedi.",
        variant: "destructive",
      });
    }
  }

  return (
    <div className="space-y-8">
      <section aria-labelledby="my-certs" className="space-y-2">
        <h2 id="my-certs" className="text-lg font-semibold">
          Sertifikalarım
        </h2>
        {mine === null ? (
          <p className="text-muted-foreground text-sm">Yükleniyor…</p>
        ) : mine.length === 0 ? (
          <EmptyState
            icon={Award}
            title="Henüz sertifikanız yok. Bir eğitimi tamamlayınca burada görünür."
          />
        ) : (
          <Table rows={mine} mine />
        )}
      </section>

      <section aria-labelledby="verify" className="space-y-2">
        <h2 id="verify" className="text-lg font-semibold">
          Sertifika doğrula
        </h2>
        <form
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (number.trim())
              window.location.href = `/verify/${encodeURIComponent(number.trim())}`;
          }}
        >
          <div className="space-y-1">
            <Label htmlFor="verify-number">Sertifika numarası</Label>
            <Input
              id="verify-number"
              value={number}
              onChange={(e) => setNumber(e.target.value)}
              placeholder="SRT-XXXX-XXXX-XXXX"
            />
          </div>
          <Button type="submit">Doğrula</Button>
        </form>
      </section>

      {canSeeRegister && (
        <section aria-labelledby="register" className="space-y-2">
          <h2 id="register" className="text-lg font-semibold">
            Verilen sertifikalar
          </h2>
          {register.length === 0 ? (
            <p className="text-muted-foreground text-sm">Kayıt yok.</p>
          ) : (
            <Table
              rows={register}
              mine={false}
              onRevoke={canRevoke ? setRevoking : undefined}
            />
          )}
        </section>
      )}

      {revoking && (
        <form
          role="dialog"
          aria-label="Sertifikayı iptal et"
          className="space-y-2 rounded-lg border p-4"
          onSubmit={(e) => {
            e.preventDefault();
            void revoke();
          }}
        >
          <p className="text-sm">
            <strong>{revoking.number}</strong> ({revoking.recipientName}) iptal
            edilecek. Doğrulamada geçersiz görünür ve sahibi indiremez.
          </p>
          <Label htmlFor="revoke-reason">İptal gerekçesi</Label>
          <Input
            id="revoke-reason"
            value={reason}
            maxLength={500}
            onChange={(e) => setReason(e.target.value)}
          />
          <div className="flex gap-2">
            <Button
              type="submit"
              variant="destructive"
              disabled={reason.trim().length < 3}
            >
              İptal et
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => setRevoking(null)}
            >
              Vazgeç
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
