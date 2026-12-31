'use client';

import {useEffect, useState} from 'react';
import {useLocale, useTranslations} from 'next-intl';
import {
  fetchAdminReturns,
  resolveAdminReturn,
  type ReturnRequest,
  type ReturnResolveAction
} from '@/lib/admin-ops';
import {formatMoneyAmount} from '@/lib/currency';

type ReturnStatusKey =
  | 'returnStatusRequested'
  | 'returnStatusApproved'
  | 'returnStatusRejected'
  | 'returnStatusRefunded';

const RETURN_STATUS_KEYS: Record<string, ReturnStatusKey> = {
  requested: 'returnStatusRequested',
  approved: 'returnStatusApproved',
  rejected: 'returnStatusRejected',
  refunded: 'returnStatusRefunded'
};

const CARD_STYLES = 'rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 px-4 py-3';
const PRIMARY_BUTTON_STYLES =
  'min-h-11 rounded-lg bg-stone-900 dark:bg-stone-100 px-4 text-sm font-medium text-white dark:text-stone-900 hover:bg-stone-800 dark:hover:bg-stone-300 disabled:opacity-60';
const SECONDARY_BUTTON_STYLES =
  'min-h-11 rounded-lg border border-stone-300 dark:border-stone-700 px-3 text-sm font-medium text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800 disabled:opacity-60';

interface AdminReturnRowProps {
  item: ReturnRequest;
  onUpdated: (item: ReturnRequest) => void;
}

function AdminReturnRow({item, onUpdated}: AdminReturnRowProps) {
  const t = useTranslations('Admin');
  const locale = useLocale();
  const [restock, setRestock] = useState(item.restock_items);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  const resolve = async (action: ReturnResolveAction) => {
    setBusy(true);
    setError(false);
    try {
      onUpdated(
        await resolveAdminReturn(item.id, {
          action,
          restockItems: action === 'refund' ? restock : false
        })
      );
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <article className={CARD_STYLES}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-stone-900 dark:text-stone-100">
            {t('returnSubOrder', {id: item.sub_order_id})}
          </h3>
          <p className="text-xs text-stone-600 dark:text-stone-300">
            {t('returnReason')}: {item.reason}
          </p>
          {item.comment !== '' && <p className="mt-1 text-xs text-stone-500 dark:text-stone-400">{item.comment}</p>}
          <p className="mt-1 text-xs text-stone-600 dark:text-stone-300">
            {t('returnRefund', {
              amount: formatMoneyAmount(Number(item.refund_amount), 'EUR', locale)
            })}
          </p>
        </div>
        <span className="rounded-full border border-stone-300 dark:border-stone-700 px-2 py-0.5 text-xs font-medium text-stone-700 dark:text-stone-200">
          {t(RETURN_STATUS_KEYS[item.status] ?? 'returnStatusRequested')}
        </span>
      </div>

      {item.status === 'requested' && (
        <div className="mt-3 flex flex-col gap-2">
          <label className="flex items-center gap-2 text-xs text-stone-700 dark:text-stone-200">
            <input
              type="checkbox"
              checked={restock}
              onChange={(event) => setRestock(event.target.checked)}
              className="h-4 w-4 rounded border-stone-300 dark:border-stone-700"
            />
            {t('returnRestockLabel')}
          </label>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void resolve('refund')}
              className={PRIMARY_BUTTON_STYLES}
            >
              {t('returnApprove')}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void resolve('reject')}
              className={SECONDARY_BUTTON_STYLES}
            >
              {t('returnReject')}
            </button>
          </div>
        </div>
      )}

      {error && (
        <p role="alert" className="mt-2 text-xs text-red-700 dark:text-red-300">
          {t('returnsError')}
        </p>
      )}
    </article>
  );
}

export function AdminReturnsPanel() {
  const t = useTranslations('Admin');
  const [items, setItems] = useState<ReturnRequest[]>([]);
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'error'>('loading');

  useEffect(() => {
    let cancelled = false;
    fetchAdminReturns().then(
      (result) => {
        if (!cancelled) {
          setItems(result);
          setLoadState('ready');
        }
      },
      () => {
        if (!cancelled) {
          setLoadState('error');
        }
      }
    );
    return () => {
      cancelled = true;
    };
  }, []);

  const handleUpdated = (updated: ReturnRequest) => {
    setItems((list) => list.map((item) => (item.id === updated.id ? updated : item)));
  };

  if (loadState === 'loading') {
    return (
      <p role="status" className="text-sm text-stone-600 dark:text-stone-300">
        {t('loading')}
      </p>
    );
  }
  if (loadState === 'error') {
    return (
      <p role="alert" className="rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950 px-3 py-2 text-sm text-red-800 dark:text-red-200">
        {t('loadError')}
      </p>
    );
  }
  if (items.length === 0) {
    return (
      <p className="rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 px-4 py-8 text-center text-sm text-stone-600 dark:text-stone-300">
        {t('returnsEmpty')}
      </p>
    );
  }

  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-sm font-semibold text-stone-900 dark:text-stone-100">{t('returnsTitle')}</h2>
      <div className="flex flex-col gap-2">
        {items.map((item) => (
          <AdminReturnRow key={item.id} item={item} onUpdated={handleUpdated} />
        ))}
      </div>
    </section>
  );
}
