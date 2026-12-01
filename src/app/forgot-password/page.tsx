import type { Metadata } from "next";
import { ForgotPasswordForm } from "./forgot-password-form";

export const metadata: Metadata = {
  title: "Parolamı unuttum",
};

export default function ForgotPasswordPage() {
  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <div className="w-full max-w-sm space-y-6">
        <div className="space-y-1 text-center">
          <h1 className="text-2xl font-semibold">Parolanızı sıfırlayın</h1>
          <p className="text-muted-foreground text-sm">
            E-posta adresinizi girin, size bir sıfırlama bağlantısı gönderelim.
          </p>
        </div>
        <ForgotPasswordForm />
      </div>
    </main>
  );
}
