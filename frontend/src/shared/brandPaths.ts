/**
 * One source of truth for the Commander Auth bird.
 *
 * `BrandMark` renders these values as SVG. The WebGL orb draws the same paths
 * into a canvas, so the rasterised mark cannot drift from the vector one.
 */

export const BRAND_MARK_VIEWBOX = '145 102 740 740';
export const BRAND_MARK_BOX = { x: 145, y: 102, size: 740 } as const;
export const BRAND_MARK_STROKE_WIDTH = 26;

export const BRAND_MARK_OUTLINE =
  'M 380 340C 410 180 620 150 710 290C 740 340 750 400 745 450C 780 410 845 400 845 445C 845 500 780 555 720 570C 700 680 620 765 530 780C 545 735 515 715 480 730C 430 755 360 795 290 780C 365 730 385 670 305 655C 255 645 215 660 185 680C 205 605 260 575 315 555C 360 535 360 495 300 485C 250 475 230 455 260 430C 305 395 365 400 380 340 Z';

export interface BrandMarkEye {
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  rotate: number;
}

export const BRAND_MARK_EYES: readonly BrandMarkEye[] = [
  { cx: 535, cy: 375, rx: 28, ry: 42, rotate: -10 },
  { cx: 672, cy: 352, rx: 26, ry: 38, rotate: -10 },
];

export const BRAND_MARK_BEAK =
  'M 580 412C 605 422 632 414 652 396C 656 418 636 440 610 440C 588 440 575 425 580 412 Z';
