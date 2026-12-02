import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { CheckCircle2, XCircle } from "lucide-react";
import { getServerSessionContext } from "@/server/http/request-context";
import { NotFoundError } from "@/server/http/handler";
import { safeDecodeURIComponent } from "@/server/http/params";
import {
  verifyCertificate,
  type VerificationDto,
} from "@/modules/certificates";
import { PageHeader } from "@/components/app/page-header";
import { formatDate } from "@/lib/format";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("verify"))("title") };
}

/** The page a certificate's QR code opens. It needs a signed-in person: the system is internal. */
export default async function VerifyPage({
  params,
}: {
  params: Promise<{ number: string }>;
}) {
  const t = await getTranslations("verify");
  const locale = await getLocale();
  const session = await getServerSessionContext();
  const { number } = await params;
  if (!session) redirect(`/login`);
  let result: VerificationDto | null = null;
  try {
    result = await verifyCertificate(safeDecodeURIComponent(number));
  } catch (err) {
    if (!(err instanceof NotFoundError)) throw err;
  }
  return (
    <div className="mx-auto max-w-xl space-y-4">
      <PageHeader
        title={t("title")}
        breadcrumbs={[
          { label: t("breadcrumbCertificates"), href: "/certificates" },
          { label: t("breadcrumbVerify") },
        ]}
      />
      {!result ? (
        <p
          role="status"
          className="flex items-center gap-2 rounded-md border px-4 py-3"
        >
          <XCircle className="text-destructive size-5" aria-hidden />{" "}
          {t("notFound")}
        </p>
      ) : (
        <div role="status" className="space-y-2 rounded-lg border p-4">
          <p className="flex items-center gap-2 text-lg font-semibold">
            {result.valid ? (
              <CheckCircle2 className="text-success size-5" aria-hidden />
            ) : (
              <XCircle className="text-destructive size-5" aria-hidden />
            )}
            {result.valid ? t("valid") : t("revoked")}
          </p>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="text-muted-foreground">{t("number")}</dt>
            <dd className="font-mono">{result.number}</dd>
            <dt className="text-muted-foreground">{t("fullName")}</dt>
            <dd>{result.recipientName}</dd>
            <dt className="text-muted-foreground">{t("course")}</dt>
            <dd>{result.courseTitle}</dd>
            <dt className="text-muted-foreground">{t("issuedAt")}</dt>
            <dd>{formatDate(result.issuedAt, locale)}</dd>
            {!result.valid && result.revokedAt && (
              <>
                <dt className="text-muted-foreground">{t("revocation")}</dt>
                <dd>{formatDate(result.revokedAt, locale)}</dd>
              </>
            )}
          </dl>
        </div>
      )}
    </div>
  );
}
