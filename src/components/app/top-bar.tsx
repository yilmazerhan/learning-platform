"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { Menu } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { NAV_ICONS, type SidebarNavItem } from "@/components/app/sidebar";
import { Brand, type BrandProps } from "@/components/app/brand";
import { LanguageSwitcher } from "@/components/app/language-switcher";
import { NotificationBell } from "@/components/app/notification-bell";
import { UserMenu } from "@/components/app/user-menu";
import type { AuthProvider } from "@/generated/prisma/client";

export function TopBar({
  navItems,
  displayName,
  email,
  authProvider,
  brand,
}: {
  navItems: SidebarNavItem[];
  displayName: string;
  email: string;
  authProvider: AuthProvider;
  brand: BrandProps;
}) {
  const t = useTranslations("shell");
  const pathname = usePathname();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  return (
    <header className="bg-background/75 flex h-14 shrink-0 items-center gap-3 border-b px-3 backdrop-blur-md">
      <Sheet open={mobileNavOpen} onOpenChange={setMobileNavOpen}>
        <Button
          variant="ghost"
          size="icon"
          className="lg:hidden"
          aria-label={t("openMenu")}
          onClick={() => setMobileNavOpen(true)}
        >
          <Menu aria-hidden />
        </Button>
        <SheetContent side="left" className="w-64 p-0">
          <SheetHeader>
            <SheetTitle className="text-base">
              <Brand {...brand} />
            </SheetTitle>
          </SheetHeader>
          <nav
            aria-label={t("mainNav")}
            className="flex flex-col gap-1 px-2 pb-4"
          >
            {navItems.map((item) => {
              const active =
                pathname === item.href || pathname.startsWith(`${item.href}/`);
              const Icon = NAV_ICONS[item.iconId];
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setMobileNavOpen(false)}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "flex items-center gap-3 rounded-md px-2.5 py-2 text-sm font-medium",
                    active
                      ? "bg-accent text-accent-foreground"
                      : "text-muted-foreground hover:bg-accent hover:text-accent-foreground",
                  )}
                >
                  <Icon className="size-4 shrink-0" aria-hidden />
                  {item.label}
                </Link>
              );
            })}
          </nav>
        </SheetContent>
      </Sheet>

      <Link href="/dashboard" className="hidden lg:flex">
        <Brand {...brand} />
      </Link>

      <div className="max-w-md flex-1" />

      <div className="ml-auto flex items-center gap-1">
        <LanguageSwitcher className="mr-1" />
        <NotificationBell />
        <UserMenu
          displayName={displayName}
          email={email}
          authProvider={authProvider}
        />
      </div>
    </header>
  );
}
