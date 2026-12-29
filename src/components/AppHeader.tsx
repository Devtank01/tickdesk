"use client";

import React, { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Settings, LogOut, Menu, X } from "lucide-react";

export interface AppHeaderProps {
  badgeLabel?: string;
  badgeTone?: "amber" | "mint" | "cyan" | "coral";
  initials?: string;
  onMobileDrawerToggle?: () => void;
  showMobileStudioButton?: boolean;
}

const NAV_ITEMS = [
  { href: "/", label: "Workspace" },
  { href: "/strategies", label: "Strategies" },
  { href: "/runs", label: "Run history" },
  { href: "/data", label: "Data" },
];

export function TickDeskLogo({ size = 24 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 28 28"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M5 18L10 13M10 13V8M10 13V20"
        stroke="#52dcf0"
        strokeWidth="2.3"
        strokeLinecap="round"
      />
      <rect x="8.2" y="10.5" width="3.6" height="6.5" rx="1" fill="#52dcf0" />
      <path
        d="M17.5 6V22"
        stroke="#32d6a4"
        strokeWidth="2.3"
        strokeLinecap="round"
      />
      <rect x="15.7" y="9" width="3.6" height="8.5" rx="1" fill="#32d6a4" />
      <path
        d="M23.5 11V19"
        stroke="#52dcf0"
        strokeWidth="2.1"
        strokeLinecap="round"
        opacity="0.85"
      />
    </svg>
  );
}

export function AppHeader({
  badgeLabel,
  badgeTone = "amber",
  initials = "DT",
  onMobileDrawerToggle,
  showMobileStudioButton = false,
}: AppHeaderProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [menuOpen, setMenuOpen] = useState(false);

  const toneClass =
    badgeTone === "mint"
      ? "bg-[#0f3028] border-[#1f6250] text-[#32d6a4]"
      : badgeTone === "coral"
        ? "bg-[#361a20] border-[#6e2d38] text-[#f0656d]"
        : badgeTone === "cyan"
          ? "bg-[#10323c] border-[#215f72] text-[#52dcf0]"
          : "bg-[#2b2314] border-[#634d23] text-[#eec268]";

  async function handleLogout() {
    await fetch("/api/auth/logout", { method: "POST" });
    setMenuOpen(false);
    router.push("/login");
    router.refresh();
  }

  return (
    <header className="h-[56px] shrink-0 border-b border-[var(--td-border)] bg-[var(--td-surface)] px-4 flex items-center justify-between gap-3 z-30">
      <div className="flex items-center gap-6 min-w-0">
        <Link
          href="/"
          className="flex items-center gap-2.5 text-[var(--td-text)] no-underline shrink-0"
        >
          <TickDeskLogo size={24} />
          <span className="text-[17px] font-semibold tracking-[-0.03em]">
            TickDesk
          </span>
        </Link>

        <nav
          aria-label="Primary"
          className="hidden md:flex items-center gap-5 h-[56px]"
        >
          {NAV_ITEMS.map((item) => {
            const active =
              item.href === "/"
                ? pathname === "/" || pathname.startsWith("/runs/")
                : pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`relative h-full flex items-center px-1 text-[13.5px] font-medium transition-colors ${
                  active
                    ? "text-[var(--td-cyan)]"
                    : "text-[var(--td-text-muted)] hover:text-[var(--td-text)]"
                }`}
              >
                {item.label}
                {active && (
                  <span className="absolute bottom-0 left-0 right-0 h-[2px] bg-[var(--td-cyan)]" />
                )}
              </Link>
            );
          })}
        </nav>
      </div>

      <div className="flex items-center gap-2.5 shrink-0">
        {badgeLabel && (
          <span
            className={`hidden sm:inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[10.5px] font-semibold tracking-[0.06em] uppercase ${toneClass}`}
          >
            <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden="true" />
            {badgeLabel}
          </span>
        )}

        <Link
          href="/settings"
          aria-label="Settings"
          className={`h-8 w-8 rounded-lg flex items-center justify-center border transition-colors ${
            pathname.startsWith("/settings")
              ? "border-[var(--td-cyan)] bg-[var(--td-cyan-dim)] text-[var(--td-cyan)]"
              : "border-transparent text-[var(--td-text-muted)] hover:text-[var(--td-text)] hover:bg-[var(--td-surface-elevated)]"
          }`}
        >
          <Settings size={17} />
        </Link>

        <div className="relative">
          <button
            type="button"
            onClick={() => setMenuOpen((v) => !v)}
            aria-label="Owner menu"
            className="h-8 w-8 rounded-full border border-[var(--td-border-strong)] bg-[#142534] text-[11px] font-semibold text-[var(--td-text)] flex items-center justify-center hover:border-[var(--td-cyan)] cursor-pointer"
          >
            {initials}
          </button>
          {menuOpen && (
            <div className="absolute right-0 mt-2 w-44 rounded-lg border border-[var(--td-border-strong)] bg-[var(--td-surface-elevated)] shadow-xl py-1 z-50">
              <div className="md:hidden border-b border-[var(--td-border)] pb-1 mb-1">
                {NAV_ITEMS.map((item) => (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setMenuOpen(false)}
                    className="block px-3 py-1.5 text-[13px] text-[var(--td-text)] hover:bg-[#1a2b3b]"
                  >
                    {item.label}
                  </Link>
                ))}
              </div>
              <Link
                href="/settings"
                onClick={() => setMenuOpen(false)}
                className="flex items-center gap-2 px-3 py-1.5 text-[13px] text-[var(--td-text-muted)] hover:text-[var(--td-text)] hover:bg-[#1a2b3b]"
              >
                <Settings size={14} /> Settings
              </Link>
              <button
                type="button"
                onClick={handleLogout}
                className="w-full flex items-center gap-2 px-3 py-1.5 text-[13px] text-[var(--td-coral)] hover:bg-[#2a1920] cursor-pointer text-left"
              >
                <LogOut size={14} /> Sign out
              </button>
            </div>
          )}
        </div>

        {showMobileStudioButton && onMobileDrawerToggle && (
          <button
            type="button"
            onClick={onMobileDrawerToggle}
            aria-label="Toggle Strategy Studio"
            className="lg:hidden h-8 w-8 rounded-lg border border-[var(--td-border-strong)] bg-[var(--td-surface-elevated)] flex items-center justify-center text-[var(--td-cyan)] cursor-pointer"
          >
            <Menu size={17} />
          </button>
        )}
      </div>
    </header>
  );
}

export function DrawerCloseButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label="Close panel"
      className="h-7 w-7 rounded-md flex items-center justify-center text-[var(--td-text-muted)] hover:text-[var(--td-text)] hover:bg-[var(--td-surface-elevated)] cursor-pointer"
    >
      <X size={16} />
    </button>
  );
}
