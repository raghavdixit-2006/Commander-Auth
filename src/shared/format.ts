const numberFormat = new Intl.NumberFormat('en-US');
const dayFormat = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
});
const dayTimeFormat = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});
const hourFormat = new Intl.DateTimeFormat('en-US', {
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'UTC',
});
const fullFormat = new Intl.DateTimeFormat('en-US', {
  dateStyle: 'medium',
  timeStyle: 'medium',
});

export const DAY_MS = 86_400_000;
export const PAGE_SIZE = 20;

export function formatNumber(value: number): string {
  return numberFormat.format(Number(value) || 0);
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) {
    return '—';
  }

  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '—' : dayTimeFormat.format(date);
}

export function formatFull(iso: string | null | undefined): string {
  if (!iso) {
    return '—';
  }

  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '—' : fullFormat.format(date);
}

export function formatBucket(iso: string, interval: string): string {
  const date = new Date(iso);

  if (Number.isNaN(date.getTime())) {
    return '';
  }

  return interval === 'hour' ? `${hourFormat.format(date)} UTC` : dayFormat.format(date);
}

export function relativeTime(iso: string | null | undefined): string {
  if (!iso) {
    return '—';
  }

  const then = new Date(iso).getTime();

  if (!Number.isFinite(then)) {
    return '—';
  }

  const diff = Date.now() - then;

  if (diff < 45_000) {
    return diff < 0 ? 'soon' : 'just now';
  }

  const minutes = Math.round(diff / 60_000);

  if (minutes < 60) {
    return `${minutes}m ago`;
  }

  const hours = Math.round(minutes / 60);

  if (hours < 24) {
    return `${hours}h ago`;
  }

  const days = Math.round(hours / 24);

  if (days < 30) {
    return `${days}d ago`;
  }

  return dayFormat.format(new Date(then));
}

export function initials(name: string | null | undefined): string {
  const words = String(name ?? '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  if (words.length === 0) {
    return '·';
  }

  return words
    .slice(0, 2)
    .map((word) => word[0])
    .join('')
    .toUpperCase();
}

export function titleCase(value: string | null | undefined): string {
  return String(value ?? '')
    .toLowerCase()
    .replace(/(^|[\s_-])([a-z])/g, (_match, separator, letter) => separator + letter.toUpperCase());
}
