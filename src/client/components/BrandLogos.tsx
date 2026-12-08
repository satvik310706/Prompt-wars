import { useId } from 'react';

interface LogoProps {
  size?: number;
  className?: string;
}

/**
 * Custom vector emblem for AEGIS-Swarm: faceted protection shield containing
 * the triad relief supply-chain triangle (Depot -> Router -> Clinic).
 */
export function AegisBrandLogo({ size = 38, className = '' }: LogoProps) {
  const gradId = useId();
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      fill="none"
      className={`aegis-brand-svg ${className}`.trim()}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradId} x1="6" y1="4" x2="42" y2="44" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="var(--accent-strong)" />
          <stop offset="100%" stopColor="var(--teal)" />
        </linearGradient>
      </defs>
      <rect x="2" y="2" width="44" height="44" rx="13" fill={`url(#${gradId})`} />
      <path
        d="M24 9.5L36.5 14.8V24.8C36.5 31.8 31.1 37.1 24 39.5C16.9 37.1 11.5 31.8 11.5 24.8V14.8L24 9.5Z"
        stroke="var(--accent-ink-on)"
        strokeOpacity="0.88"
        strokeWidth="1.9"
        strokeLinejoin="round"
        fill="rgba(255,255,255,0.08)"
      />
      <path
        d="M17 28L24 17.5L31 28M18.8 26.8H29.2"
        stroke="var(--accent-ink-on)"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="24" cy="17.5" r="2.4" fill="var(--accent-ink-on)" />
      <circle cx="17" cy="28" r="2" fill="var(--accent-ink-on)" fillOpacity="0.92" />
      <circle cx="31" cy="28" r="2" fill="var(--accent-ink-on)" fillOpacity="0.92" />
    </svg>
  );
}

/**
 * Custom vector emblem for the AEGIS Copilot RAG assistant: octagonal
 * telemetry core with neural spark star and optional orbital thinking ring.
 */
export function ChatbotCopilotLogo({
  size = 28,
  animated = false,
  className = '',
}: LogoProps & { animated?: boolean }) {
  const gradId = useId();
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      fill="none"
      className={`copilot-logo-svg ${animated ? 'is-thinking' : ''} ${className}`.trim()}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradId} x1="6" y1="6" x2="42" y2="42" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="var(--teal)" />
          <stop offset="100%" stopColor="var(--accent-strong)" />
        </linearGradient>
      </defs>
      <circle cx="24" cy="24" r="21" fill={`url(#${gradId})`} />
      <circle
        cx="24"
        cy="24"
        r="16.5"
        stroke="var(--accent-ink-on)"
        strokeOpacity="0.34"
        strokeWidth="1.4"
        strokeDasharray="6 5"
        className="copilot-orbit-ring"
      />
      <path
        d="M24 12.5L26.6 21.4L35.5 24L26.6 26.6L24 35.5L21.4 26.6L12.5 24L21.4 21.4L24 12.5Z"
        fill="var(--accent-ink-on)"
      />
      <circle cx="35.5" cy="13.5" r="2.2" fill="var(--accent-ink-on)" fillOpacity="0.9" className="copilot-orbit-node" />
      <circle cx="13" cy="34.5" r="1.8" fill="var(--accent-ink-on)" fillOpacity="0.72" className="copilot-orbit-node" />
    </svg>
  );
}
