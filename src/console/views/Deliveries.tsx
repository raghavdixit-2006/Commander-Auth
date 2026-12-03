import { useEffect, useState } from 'react';
import { formatFull, PAGE_SIZE, relativeTime, titleCase } from '../../shared/format.js';
import { useApiFailure, useConsole } from '../context.js';
import type { Delivery, Page } from '../types.js';
import {
  ActionsPortal,
  deliveryTone,
  EmptyCard,
  LoadMore,
  PageError,
  Pill,
  RefreshButton,
  SkeletonTable,
  TableFoot,
} from '../ui.js';

export function Deliveries() {
  const { client, refresh, toast } = useConsole();
  const fail = useApiFailure();
  const [items, setItems] = useState<Delivery[]>([]);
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

    void client
      .request<Page<Delivery>>(`/v1/notifications/deliveries?${query.toString()}`)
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
  }, [client, fail]);

  async function loadMore(): Promise<void> {
    if (cursor === null || loadingMore) {
      return;
    }

    setLoadingMore(true);

    const query = new URLSearchParams({ limit: String(PAGE_SIZE), cursor });

    try {
      const page = await client.request<Page<Delivery>>(
        `/v1/notifications/deliveries?${query.toString()}`,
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
        <EmptyCard icon="check" title="No deliveries yet">
          Once an OTP is generated, the worker picks it up and its provider attempt appears here.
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
                <th>Status</th>
                <th>Provider</th>
                <th>Attempts</th>
                <th>Last error</th>
                <th>Created</th>
                <th>Sent</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id}>
                  <td>
                    <Pill label={titleCase(item.status)} tone={deliveryTone(item.status)} />
                  </td>
                  <td className="dim">{item.provider}</td>
                  <td className="mono">
                    {item.attempts} / {item.maxAttempts}
                  </td>
                  <td className="cell-error" title={item.lastError ?? ''}>
                    {item.lastError ? item.lastError : <span className="dim">—</span>}
                  </td>
                  <td className="dim nowrap" title={formatFull(item.createdAt)}>
                    {relativeTime(item.createdAt)}
                  </td>
                  <td className="dim nowrap" title={formatFull(item.sentAt)}>
                    {item.sentAt ? relativeTime(item.sentAt) : <span className="dim">—</span>}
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
