import type { IconType } from 'react-icons';
import {
  LuArrowRight,
  LuBuilding2,
  LuChartLine,
  LuCheck,
  LuClock,
  LuCode,
  LuCopy,
  LuFolder,
  LuInbox,
  LuKeyRound,
  LuLayoutGrid,
  LuMail,
  LuPalette,
  LuPlus,
  LuRefreshCw,
  LuSend,
  LuShield,
  LuTrash2,
  LuTriangleAlert,
} from 'react-icons/lu';

/** The icons the legacy console drew inline, now from `react-icons/lu`. */
export const icons = {
  refresh: LuRefreshCw,
  plus: LuPlus,
  copy: LuCopy,
  trash: LuTrash2,
  check: LuCheck,
  alert: LuTriangleAlert,
  mail: LuMail,
  code: LuCode,
  shield: LuShield,
  key: LuKeyRound,
  chart: LuChartLine,
  clock: LuClock,
  arrow: LuArrowRight,
  folder: LuFolder,
  building: LuBuilding2,
  grid: LuLayoutGrid,
  inbox: LuInbox,
  send: LuSend,
  palette: LuPalette,
} satisfies Record<string, IconType>;

export type IconName = keyof typeof icons;

interface IconProps {
  name: IconName;
  className?: string;
  strokeWidth?: number;
}

export function Icon({ name, className = 'icon', strokeWidth = 1.8 }: IconProps) {
  const Component = icons[name];

  return (
    <Component
      className={className}
      strokeWidth={strokeWidth}
      aria-hidden="true"
      focusable="false"
    />
  );
}
