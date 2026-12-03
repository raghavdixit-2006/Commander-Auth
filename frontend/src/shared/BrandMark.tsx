import {
  BRAND_MARK_BEAK,
  BRAND_MARK_EYES,
  BRAND_MARK_OUTLINE,
  BRAND_MARK_STROKE_WIDTH,
  BRAND_MARK_VIEWBOX,
} from './brandPaths.js';

interface BrandMarkProps {
  className?: string;
}

/**
 * The line-art mark used by the site, console, and guide. It is always
 * decorative: the surrounding link or heading carries the accessible name.
 * Colour comes from `currentColor`.
 */
export function BrandMark({ className }: BrandMarkProps) {
  return (
    <svg className={className} viewBox={BRAND_MARK_VIEWBOX} aria-hidden="true" focusable="false">
      <path
        d={BRAND_MARK_OUTLINE}
        fill="none"
        stroke="currentColor"
        strokeWidth={BRAND_MARK_STROKE_WIDTH}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {BRAND_MARK_EYES.map((eye) => (
        <ellipse
          key={`${eye.cx}-${eye.cy}`}
          cx={eye.cx}
          cy={eye.cy}
          rx={eye.rx}
          ry={eye.ry}
          transform={`rotate(${eye.rotate} ${eye.cx} ${eye.cy})`}
          fill="currentColor"
        />
      ))}
      <path d={BRAND_MARK_BEAK} fill="currentColor" />
    </svg>
  );
}
