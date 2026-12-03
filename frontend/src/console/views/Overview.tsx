import { type ReactNode, useEffect, useState } from 'react';
import { formatFull, formatNumber, relativeTime, titleCase } from '../../shared/format.js';
import { Icon, type IconName } from '../../shared/icons.js';
import { Chart } from '../Chart.js';
import { useApiFailure, useConsole } from '../context.js';
import type { Delivery, Page, SeriesPoint, UsageSummary, Verification } from '../types.js';
import {
  ActionsPortal,
  deliveryTone,
  EmptyRow,
  ErrorRow,
  PageError,
  Pill,
  RefreshButton,
  SkeletonChart,
  SkeletonKpis,
  SkeletonTable,
  verificationTone,
} from '../ui.js';

interface OverviewData {
  summary: UsageSummary;
  previous: UsageSummary | null;
  series: { points: SeriesPoint[] } | null;
  verifications: Page<Verification> | null;
  deliveries: Page<Delivery> | null;
}

function DeltaMeta({
  current,
  previous,
  range,
}: {
  current: number;
  previous: number | null;
  range: number;
}) {
  if (previous === null) {
    return <span>Comparison unavailable</span>;
  }

  return (
    <>
      <Delta current={current} previous={previous} /> <span>vs previous {range}d</span>
    </>
  );
}

function Delta({ current, previous }: { current: number; previous: number }) {
  if (previous === 0) {
    return current === 0 ? (
      <span className="delta flat">no change</span>
    ) : (
      <span className="delta up">new</span>
    );
  }

  const percent = ((current - previous) / previous) * 100;

  if (Math.abs(percent) < 0.5) {
    return <span className="delta flat">no change</span>;
  }

  return (
    <span className={`delta ${percent > 0 ? 'up' : 'down'}`}>
      {percent > 0 ? '↑' : '↓'} {Math.abs(percent).toFixed(0)}%
    </span>
  );
}

function KpiCard({
  label,
  value,
  meta,
  iconName,
}: {
  label: string;
  value: ReactNode;
  meta: ReactNode;
  iconName: IconName;
}) {
  return (
    <div className="card kpi">
      <div className="kpi-label">
        <span>{label}</span>
        <span className="kpi-icon">
          <Icon name={iconName} />
        </span>
      </div>
      <div className="kpi-value">{value}</div>
      <div className="kpi-meta">{meta}</div>
    </div>
  );
}

export function Overview() {
  const { client, overviewRange, setOverviewRange, refresh } = useConsole();
  const fail = useApiFailure();
  const [data, setData] = useState<OverviewData | null>(null);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    let cancelled = false;

    setData(null);
    setError(null);

    const to = new Date();
    const from = new Date(to.getTime() - overviewRange * 86_400_000);
    const previousTo = from;
    const previousFrom = new Date(from.getTime() - overviewRange * 86_400_000);
    const window = `from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(
      to.toISOString(),
    )}`;
    const previousWindow = `from=${encodeURIComponent(
      previousFrom.toISOString(),
    )}&to=${encodeURIComponent(previousTo.toISOString())}`;

    void Promise.allSettled([
      client.request<UsageSummary>(`/v1/usage/summary?${window}`),
      client.request<UsageSummary>(`/v1/usage/summary?${previousWindow}`),
      client.request<{ points: SeriesPoint[] }>(`/v1/usage/series?${window}&interval=day`),
      client.request<Page<Verification>>('/v1/otp/verifications?limit=5'),
      client.request<Page<Delivery>>('/v1/notifications/deliveries?limit=5'),
    ]).then(
      ([summaryResult, previousResult, seriesResult, verificationsResult, deliveriesResult]) => {
        if (cancelled) {
          return;
        }

        if (summaryResult.status === 'rejected') {
          if (!fail(summaryResult.reason)) {
            setError(summaryResult.reason);
          }
          return;
        }

        setData({
          summary: summaryResult.value,
          previous: previousResult?.status === 'fulfilled' ? previousResult.value : null,
          series: seriesResult?.status === 'fulfilled' ? seriesResult.value : null,
          verifications:
            verificationsResult?.status === 'fulfilled' ? verificationsResult.value : null,
          deliveries: deliveriesResult?.status === 'fulfilled' ? deliveriesResult.value : null,
        });
      },
    );

    return () => {
      cancelled = true;
    };
  }, [client, overviewRange, fail]);

  const actions = (
    <ActionsPortal>
      <fieldset className="segmented" aria-label="Time range">
        {[7, 30, 90].map((range) => (
          <button
            type="button"
            key={range}
            aria-pressed={overviewRange === range}
            onClick={() => setOverviewRange(range)}
          >
            {range}d
          </button>
        ))}
      </fieldset>
      <RefreshButton />
    </ActionsPortal>
  );

  if (error !== null) {
    return <PageError error={error} onRetry={refresh} />;
  }

  if (data === null) {
    return (
      <>
        {actions}
        <SkeletonKpis />
        <SkeletonChart />
        <div className="grid-2">
          <SkeletonTable />
          <SkeletonTable />
        </div>
      </>
    );
  }

  const { summary, previous, series, verifications, deliveries } = data;
  const generated = summary.counts['otp.generated'] ?? 0;
  const verified = summary.counts['otp.verified'] ?? 0;
  const sent = summary.counts['email.sent'] ?? 0;
  const failed = summary.counts['email.failed'] ?? 0;
  const rate = generated === 0 ? 0 : (verified / generated) * 100;

  const verificationRows =
    verifications === null ? (
      <ErrorRow colSpan={3} message="Could not load recent verifications." />
    ) : verifications.items.length === 0 ? (
      <EmptyRow colSpan={3} message="No verifications yet." />
    ) : (
      verifications.items.map((item) => (
        <tr key={item.id}>
          <td className="cell-email" title={item.email}>
            {item.email}
          </td>
          <td>
            <Pill label={titleCase(item.status)} tone={verificationTone(item.status)} />
          </td>
          <td className="dim nowrap" title={formatFull(item.createdAt)}>
            {relativeTime(item.createdAt)}
          </td>
        </tr>
      ))
    );

  const deliveryRows =
    deliveries === null ? (
      <ErrorRow colSpan={3} message="Could not load recent deliveries." />
    ) : deliveries.items.length === 0 ? (
      <EmptyRow colSpan={3} message="No deliveries yet." />
    ) : (
      deliveries.items.map((item) => (
        <tr key={item.id}>
          <td>
            <Pill label={titleCase(item.status)} tone={deliveryTone(item.status)} />
          </td>
          <td className="dim">{item.provider}</td>
          <td className="dim nowrap" title={formatFull(item.createdAt)}>
            {relativeTime(item.createdAt)}
          </td>
        </tr>
      ))
    );

  return (
    <>
      {actions}
      <div className="grid-kpi">
        <KpiCard
          label="OTP generated"
          value={formatNumber(generated)}
          meta={
            <DeltaMeta
              current={generated}
              previous={previous === null ? null : (previous.counts['otp.generated'] ?? 0)}
              range={overviewRange}
            />
          }
          iconName="code"
        />
        <KpiCard
          label="Verified"
          value={formatNumber(verified)}
          meta={
            <DeltaMeta
              current={verified}
              previous={previous === null ? null : (previous.counts['otp.verified'] ?? 0)}
              range={overviewRange}
            />
          }
          iconName="check"
        />
        <KpiCard
          label="Verification rate"
          value={`${rate.toFixed(1)}%`}
          meta={
            <span>
              {formatNumber(verified)} of {formatNumber(generated)} codes
            </span>
          }
          iconName="shield"
        />
        <KpiCard
          label="Email failures"
          value={formatNumber(failed)}
          meta={<span>{formatNumber(sent)} delivered</span>}
          iconName="mail"
        />
      </div>

      {failed > 0 ? (
        <div className="notice">
          <Icon name="alert" />{' '}
          <span>
            {formatNumber(failed)} email{failed === 1 ? '' : 's'} failed in this window. Check{' '}
            <a className="inline-link" href="#deliveries">
              deliveries
            </a>{' '}
            for the provider error.
          </span>
        </div>
      ) : null}

      <div className="card chart-card">
        <div className="card-head">
          <div>
            <p className="card-title">Verification volume</p>
            <p className="card-sub">UTC days · last {overviewRange} days</p>
          </div>
          <div className="legend">
            <span>
              <i className="legend-swatch swatch-generated"></i>Generated
            </span>
            <span>
              <i className="legend-swatch swatch-verified"></i>Verified
            </span>
          </div>
        </div>
        {series === null ? (
          <div className="table-empty table-empty--error">
            Could not load the usage series. The totals above are still current.
          </div>
        ) : (
          <Chart points={series.points} interval="day" />
        )}
      </div>

      <div className="grid-2">
        <div className="card table-card">
          <div className="card-head padded">
            <div>
              <p className="card-title">Recent verifications</p>
              <p className="card-sub">Newest first</p>
            </div>
            <a className="inline-link" href="#verifications">
              View all <Icon name="arrow" />
            </a>
          </div>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Recipient</th>
                  <th>Status</th>
                  <th>Created</th>
                </tr>
              </thead>
              <tbody>{verificationRows}</tbody>
            </table>
          </div>
        </div>

        <div className="card table-card">
          <div className="card-head padded">
            <div>
              <p className="card-title">Recent deliveries</p>
              <p className="card-sub">Provider attempts</p>
            </div>
            <a className="inline-link" href="#deliveries">
              View all <Icon name="arrow" />
            </a>
          </div>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Status</th>
                  <th>Provider</th>
                  <th>Created</th>
                </tr>
              </thead>
              <tbody>{deliveryRows}</tbody>
            </table>
          </div>
        </div>
      </div>
    </>
  );
}
