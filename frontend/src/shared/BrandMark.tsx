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
    <svg className={className} viewBox="145 102 740 740" aria-hidden="true" focusable="false">
      <path
        d="M 380 340C 410 180 620 150 710 290C 740 340 750 400 745 450C 780 410 845 400 845 445C 845 500 780 555 720 570C 700 680 620 765 530 780C 545 735 515 715 480 730C 430 755 360 795 290 780C 365 730 385 670 305 655C 255 645 215 660 185 680C 205 605 260 575 315 555C 360 535 360 495 300 485C 250 475 230 455 260 430C 305 395 365 400 380 340 Z"
        fill="none"
        stroke="currentColor"
        strokeWidth={26}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <ellipse
        cx="535"
        cy="375"
        rx="28"
        ry="42"
        transform="rotate(-10 535 375)"
        fill="currentColor"
      />
      <ellipse
        cx="672"
        cy="352"
        rx="26"
        ry="38"
        transform="rotate(-10 672 352)"
        fill="currentColor"
      />
      <path
        d="M 580 412C 605 422 632 414 652 396C 656 418 636 440 610 440C 588 440 575 425 580 412 Z"
        fill="currentColor"
      />
    </svg>
  );
}
