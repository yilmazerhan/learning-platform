"use client";

import { ChangePasswordDialog } from "@/components/app/change-password-dialog";

/** Shown instead of the app shell while the account's password is one an administrator set. */
export function ForcedPasswordChange() {
  return <ChangePasswordDialog open forced onOpenChange={() => undefined} />;
}
