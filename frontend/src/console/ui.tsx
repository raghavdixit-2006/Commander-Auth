import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ApiError } from '../shared/api.js';
import { Icon } from '../shared/icons.js';
import { useConsole } from './context.js';

export function Pill({ label, tone }: { label: string; tone: string }) {
  return <span className={`pill ${tone}`}>{label}</span>;
}

export function verificationTone(status: string): string {
  if (status === 'VERIFIED') {
    return 'pill-ok';
  }

  if (status === 'PENDING') {
    return 'pill-warn';
  }

  if (status === 'INVALIDATED') {
    return 'pill-danger';
  }

  return 'pill-neutral';
}

export function deliveryTone(status: string): string {
  if (status === 'SENT') {
    return 'pill-ok';
  }

  if (status === 'PENDING') {
    return 'pill-info';
  }

  if (status === 'SENDING') {
    return 'pill-warn';
  }

  if (status === 'DEAD') {
    return 'pill-danger';
  }

  return 'pill-neutral';
}

interface EmptyCardProps {
  icon: 'mail' | 'check' | 'folder' | 'key';
  title: string;
  children: ReactNode;
  action?: ReactNode;
}

export function EmptyCard({ icon, title, children, action }: EmptyCardProps) {
  return (
    <div className="card empty">
      <span className="empty-icon">
        <Icon name={icon} />
      </span>
      <h3>{title}</h3>
      <p>{children}</p>
      {action}
    </div>
  );
}

export function PageError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const forbidden = error instanceof ApiError && error.status === 403;
  const title = forbidden ? 'Not available for this account' : 'Could not load this page';
  const message = forbidden
    ? `This account is missing a scope this page needs. ${
        error instanceof Error ? error.message : ''
      }`
    : error instanceof Error
      ? error.message || 'Something went wrong while loading the page.'
      : 'Something went wrong while loading the page.';

  return (
    <div className="card empty">
      <span className="empty-icon">
        <Icon name={forbidden ? 'shield' : 'alert'} />
      </span>
      <h3>{title}</h3>
      <p>{message}</p>
      <button type="button" className="button" onClick={onRetry}>
        Try again
      </button>
    </div>
  );
}

export function SkeletonTable() {
  return <div className="skeleton skeleton-table"></div>;
}

export function SkeletonKpis() {
  return (
    <div className="skeleton-grid">
      <div className="skeleton skeleton-kpi"></div>
      <div className="skeleton skeleton-kpi"></div>
      <div className="skeleton skeleton-kpi"></div>
      <div className="skeleton skeleton-kpi"></div>
    </div>
  );
}

export function SkeletonChart() {
  return <div className="skeleton skeleton-chart"></div>;
}

export function ErrorRow({ colSpan, message }: { colSpan: number; message: string }) {
  return (
    <tr>
      <td colSpan={colSpan}>
        <div className="table-empty table-empty--error">
          <span className="table-empty__icon">
            <Icon name="alert" />
          </span>
          <span className="table-empty__title">{message}</span>
          <span className="table-empty__hint">Refresh to try again.</span>
        </div>
      </td>
    </tr>
  );
}

export function EmptyRow({ colSpan, message }: { colSpan: number; message: string }) {
  return (
    <tr>
      <td colSpan={colSpan}>
        <div className="table-empty">{message}</div>
      </td>
    </tr>
  );
}

export function TableFoot({ summary, children }: { summary: ReactNode; children: ReactNode }) {
  return (
    <div className="table-foot">
      <span>{summary}</span>
      {children}
    </div>
  );
}

interface LoadMoreProps {
  hasMore: boolean;
  loading: boolean;
  onLoadMore: () => void;
}

export function LoadMore({ hasMore, loading, onLoadMore }: LoadMoreProps) {
  if (!hasMore) {
    return <span className="dim">End of results</span>;
  }

  return (
    <button type="button" className="button small" disabled={loading} onClick={onLoadMore}>
      {loading ? 'Loading…' : 'Load more'}
    </button>
  );
}

export function Chips({ values, limit = 2 }: { values: string[]; limit?: number }) {
  const visible = values.slice(0, limit);
  const rest = values.length - visible.length;

  return (
    <span className="chips">
      {visible.map((value) => (
        <span className="chip" key={value}>
          {value}
        </span>
      ))}
      {rest > 0 ? <span className="chip chip-more">+{rest}</span> : null}
    </span>
  );
}

export function ActionsPortal({ children }: { children: ReactNode }) {
  const { actionsHost } = useConsole();

  return actionsHost === null ? null : createPortal(children, actionsHost);
}

export function RefreshButton({ label = 'Refresh' }: { label?: string }) {
  const { refresh } = useConsole();

  return (
    <button type="button" className="button" onClick={refresh}>
      <Icon name="refresh" /> {label}
    </button>
  );
}
