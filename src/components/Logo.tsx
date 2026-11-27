import type { CSSProperties } from "react";

/**
 * Edward.co logo: three rounded bars forming an "E" (long, short, long) in the
 * brand blue, then the wordmark in bold sans. Sized entirely in em, so the
 * intro's large logo and the header's logo have identical proportions and the
 * fly-to-header animation can scale one exactly onto the other.
 */
export function Logo({ id, className = "", style, animated = false }: { id?: string; className?: string; style?: CSSProperties; animated?: boolean }) {
  return (
    <span id={id} className={`logo ${animated ? "logo--animated" : ""} ${className}`} style={style} aria-label="Edward.co">
      <svg className="logo__mark" viewBox="0 0 26 22" aria-hidden="true">
        <rect className="logo__bar" style={{ ["--b" as string]: 0 }} x="0" y="0" width="26" height="5" rx="2.5" />
        <rect className="logo__bar" style={{ ["--b" as string]: 1 }} x="0" y="8.5" width="17" height="5" rx="2.5" />
        <rect className="logo__bar" style={{ ["--b" as string]: 2 }} x="0" y="17" width="26" height="5" rx="2.5" />
      </svg>
      <span className="logo__word" aria-hidden="true">
        Edward.co
      </span>
    </span>
  );
}
