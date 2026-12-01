import { GraduationCap } from "lucide-react";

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
    <span className="flex items-center gap-2 font-semibold">
      <GraduationCap className="text-primary size-5" aria-hidden />
      {name}
    </span>
  );
}
