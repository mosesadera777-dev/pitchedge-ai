/**
 * PitchEdge's own navigation icons: 20px grid, 1.5px strokes, square-ish terminals,
 * drawn for this product rather than taken from a stock set.
 */
import type { SVGProps } from "react";

type IconProps = { size?: number; className?: string };

function Base({ size = 18, className, children, ...rest }: IconProps & SVGProps<SVGSVGElement>) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      className={className}
      {...rest}
    >
      {children}
    </svg>
  );
}

/** Pitch with a ball on the centre spot. */
export const FixturesIcon = (p: IconProps) => (
  <Base {...p}>
    <rect x="2.5" y="4.5" width="15" height="11" rx="1.5" />
    <path d="M10 4.5v11" />
    <circle cx="10" cy="10" r="2.2" />
    <path d="M2.5 8h1.8v4H2.5M17.5 8h-1.8v4h1.8" />
  </Base>
);

/** Stepped table positions. */
export const StandingsIcon = (p: IconProps) => (
  <Base {...p}>
    <path d="M3 16.5h14" />
    <path d="M4.5 16.5V9.5h3.2v7M8.4 16.5V5h3.2v11.5M12.3 16.5v-4.8h3.2v4.8" />
  </Base>
);

/** A calibration curve over its diagonal. */
export const AnalyticsIcon = (p: IconProps) => (
  <Base {...p}>
    <path d="M3.5 3.5v13h13" />
    <path d="M5.5 14.5 15.5 5" strokeDasharray="1.4 2" />
    <path d="M5.5 14c3.5-.5 4.5-3.5 6-6 1-1.6 2.4-2.6 4-3" />
  </Base>
);

/** A shirt. */
export const PlayersIcon = (p: IconProps) => (
  <Base {...p}>
    <path d="M7.5 3.5 4 5.2 2.8 8.6l2.6 1V16.5h9.2V9.6l2.6-1L16 5.2l-3.5-1.7c-.4 1.2-1.3 2-2.5 2s-2.1-.8-2.5-2Z" />
  </Base>
);

/** A ticket with a perforated tear line. */
export const BetslipsIcon = (p: IconProps) => (
  <Base {...p}>
    <path d="M3 6.5V5a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v1.5a2 2 0 0 0 0 4V15a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-4.5a2 2 0 0 0 0-4Z" />
    <path d="M12.5 4.5v1.2M12.5 8v1.2M12.5 11.4v1.2M12.5 14.8V16" />
  </Base>
);

/** A coupon grid with one marked cell. */
export const JackpotsIcon = (p: IconProps) => (
  <Base {...p}>
    <rect x="3" y="3" width="14" height="14" rx="1.5" />
    <path d="M7.7 3v14M12.3 3v14M3 7.7h14M3 12.3h14" />
    <path d="m8.9 10 .9.9 1.5-1.7" />
  </Base>
);

/** A results line with graded points. */
export const RecordIcon = (p: IconProps) => (
  <Base {...p}>
    <path d="M3 15.5 7 11l3 2.5 6.5-7.5" />
    <circle cx="7" cy="11" r="1.1" fill="currentColor" />
    <circle cx="10" cy="13.5" r="1.1" fill="currentColor" />
    <path d="M13.5 6h3v3" />
  </Base>
);

/** Two sliders. */
export const SettingsIcon = (p: IconProps) => (
  <Base {...p}>
    <path d="M3.5 6.5h13M3.5 13.5h13" />
    <circle cx="7.5" cy="6.5" r="1.8" fill="var(--color-slate-950, #0e0e0d)" />
    <circle cx="12.5" cy="13.5" r="1.8" fill="var(--color-slate-950, #0e0e0d)" />
  </Base>
);

/** Brand mark: pitch outline, halfway line, centre circle. */
export function BrandMark({ size = 30, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 30 30" aria-hidden className={className}>
      <rect x="1.5" y="5.5" width="27" height="19" rx="2" fill="none" stroke="currentColor" strokeWidth="1.6" />
      <line x1="15" y1="5.5" x2="15" y2="24.5" stroke="currentColor" strokeWidth="1.6" />
      <circle cx="15" cy="15" r="3.6" fill="none" stroke="currentColor" strokeWidth="1.6" />
      <circle cx="15" cy="15" r="1" fill="currentColor" />
    </svg>
  );
}
