/** TSF brand artwork: the shield-and-network mark and the TSF wordmark, both inline SVG. */
import type { SidebarBrandMarkOwnerProps } from '@deepseek-ai/dsh-client-ui-sidebar/client'

/**
 * Render the TSF shield mark with the presentation requested by its host surface.
 * @param props - Host-supplied mark presentation.
 * @returns the TSF shield-and-network mark.
 */
export function TsfBrandMark({ size }: SidebarBrandMarkOwnerProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="tsf-brand-shield" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#0d9488" />
          <stop offset="1" stopColor="#22d3ee" />
        </linearGradient>
      </defs>
      <path
        d="M16 12h32v22c0 12-9 18-16 22-7-4-16-10-16-22z"
        fill="url(#tsf-brand-shield)"
        stroke="#e0ffff"
        strokeWidth="2.5"
        strokeLinejoin="round"
      />
      <g stroke="#f0fdff" strokeWidth="2" opacity="0.9">
        <path d="M32 20 24 29h16zM24 29l4 10M40 29l-4 10M28 39h8" />
      </g>
      <g fill="#0b1220" stroke="#f0fdff" strokeWidth="2">
        <circle cx="32" cy="20" r="3.4" /><circle cx="24" cy="29" r="3" /><circle cx="40" cy="29" r="3" />
        <circle cx="28" cy="39" r="3" /><circle cx="36" cy="39" r="3" /><circle cx="32" cy="48" r="3.4" />
      </g>
      <g stroke="#f0fdff" strokeWidth="2" opacity="0.9">
        <path d="M28 39l4 9M36 39l-4 9" />
      </g>
    </svg>
  )
}

/**
 * Render the TSF name artwork without its independently slotted mark.
 * @returns the TSF block-letter wordmark.
 */
export function TsfBrandName() {
  return (
    <svg width={66} height={24} viewBox="0 0 66 24" fill="currentColor" aria-hidden="true">
      {/* T */}
      <rect x="0" y="4" width="18" height="3.5" />
      <rect x="7.25" y="4" width="3.5" height="16" />
      {/* S */}
      <rect x="24" y="4" width="18" height="3.5" />
      <rect x="24" y="4" width="3.5" height="9.75" />
      <rect x="24" y="10.25" width="18" height="3.5" />
      <rect x="38.5" y="10.25" width="3.5" height="9.75" />
      <rect x="24" y="16.5" width="18" height="3.5" />
      {/* F */}
      <rect x="48" y="4" width="18" height="3.5" />
      <rect x="48" y="4" width="3.5" height="16" />
      <rect x="48" y="10.25" width="14" height="3.5" />
    </svg>
  )
}
