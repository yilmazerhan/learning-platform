export interface BrandProps {
  name: string;
  /** Present when a logo is uploaded; the value busts the browser cache on change. */
  logoVersion: string | null;
}

/** The platform's logo, or its name as text when no logo is set. Safe in server and client components. */
export function Brand({
  name,
  logoVersion,
  className,
}: BrandProps & { className?: string }) {
  if (logoVersion) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={`/api/v1/branding/logo?v=${logoVersion}`}
        alt={name}
        className={className ?? "h-8 max-w-40 object-contain"}
      />
    );
  }
  return (
    <span className="font-display flex items-center gap-2.5 text-lg font-extrabold tracking-tight">
      <svg viewBox="0 0 32 32" className="size-7 shrink-0" aria-hidden>
        <rect width="32" height="32" rx="4" fill="#2A63F6" />
        <path d="M0 32 L32 32 L32 8 Q12 8 0 32 Z" fill="#E7E84E" />
        <circle cx="10" cy="10" r="4" fill="#fff" />
      </svg>
      {name}
    </span>
  );
}
