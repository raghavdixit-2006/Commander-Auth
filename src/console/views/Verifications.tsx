import { useEffect, useState } from 'react';
import { formatDate, formatFull, PAGE_SIZE, relativeTime, titleCase } from '../../shared/format.js';
import { useApiFailure, useConsole } from '../context.js';
import type { Page, Verification } from '../types.js';
import {
  ActionsPortal,
  EmptyCard,
  LoadMore,
  PageError,
  Pill,
  RefreshButton,
  SkeletonTable,
  TableFoot,
  verificationTone,
} from '../ui.js';

const FILTERS: Array<[string, string]> = [
  ['', 'All'],
  ['PENDING', 'Pending'],
  ['VERIFIED', 'Verified'],
  ['EXPIRED', 'Expired'],
  ['INVALIDATED', 'Invalidated'],
];

export function Verifications() {
  const { client, verificationStatus, setVerificationStatus, refresh, toast } = useConsole();
  const fail = useApiFailure();
  const [items, setItems] = useState<Verification[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    let cancelled = false;

    setLoading(true);
    setError(null);
    setItems([]);
    setCursor(null);

    const query = new URLSearchParams({ limit: String(PAGE_SIZE) });

    if (verificationStatus) {
      query.set('status', verificationStatus);
    }

    void client
      .request<Page<Verification>>(`/v1/otp/verifications?${query.toString()}`)
      .then((page) => {
        if (cancelled) {
          return;
        }

        setItems(page.items);
        setCursor(page.nextCursor);
        setLoading(false);
      })
      .catch((requestError: unknown) => {
        if (cancelled) {
          return;
        }

        setLoading(false);

        if (!fail(requestError)) {
          setError(requestError);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [client, verificationStatus, fail]);

  async function loadMore(): Promise<void> {
    if (cursor === null || loadingMore) {
      return;
    }

    setLoadingMore(true);

    const query = new URLSearchParams({ limit: String(PAGE_SIZE), cursor });

    if (verificationStatus) {
      query.set('status', verificationStatus);
    }

    try {
      const page = await client.request<Page<Verification>>(
        `/v1/otp/verifications?${query.toString()}`,
      );

      setItems((current) => [...current, ...page.items]);
      setCursor(page.nextCursor);
    } catch (requestError) {
      if (!fail(requestError)) {
        toast(
          requestError instanceof Error ? requestError.message : 'Could not load more results.',
          'error',
        );
      }
    } finally {
      setLoadingMore(false);
    }
  }

  const actions = (
    <ActionsPortal>
      <fieldset className="segmented" aria-label="Filter by status">
        {FILTERS.map(([value, label]) => (
          <button
            type="button"
            key={value}
            aria-pressed={verificationStatus === value}
            onClick={() => setVerificationStatus(value)}
          >
            {label}
          </button>
        ))}
      </fieldset>
      <RefreshButton />
    </ActionsPortal>
  );

  if (error !== null) {
    return <PageError error={error} onRetry={refresh} />;
  }

  if (loading) {
    return (
      <>
        {actions}
        <SkeletonTable />
      </>
    );
  }

  if (items.length === 0) {
    return (
      <>
        {actions}
        <EmptyCard
          icon="mail"
          title={`No verifications${verificationStatus ? ' with this status' : ' yet'}`}
        >
          Generate an OTP through the API and it will appear here within a second.
        </EmptyCard>
      </>
    );
  }

  return (
    <>
      {actions}
      <div className="card table-card">
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Recipient</th>
                <th>Status</th>
                <th>Attempts</th>
                <th>Resends</th>
                <th>Created</th>
                <th>Expires</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id}>
                  <td className="cell-email" title={item.email}>
                    {item.email}
                  </td>
                  <td>
                    <Pill label={titleCase(item.status)} tone={verificationTone(item.status)} />
                  </td>
                  <td className="mono">
                    {item.attempts} / {item.maxAttempts}
                  </td>
                  <td className="mono">{item.resendCount}</td>
                  <td className="dim nowrap" title={formatFull(item.createdAt)}>
                    {relativeTime(item.createdAt)}
                  </td>
                  <td className="dim nowrap" title={formatFull(item.expiresAt)}>
                    {formatDate(item.expiresAt)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <TableFoot summary={`${items.length} shown${cursor ? '+' : ''}`}>
          <LoadMore
            hasMore={cursor !== null}
            loading={loadingMore}
            onLoadMore={() => void loadMore()}
          />
        </TableFoot>
      </div>
    </>
  );
}
