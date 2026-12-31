'use client';

import {useEffect, useState, type FormEvent} from 'react';
import {useLocale, useTranslations} from 'next-intl';
import {formatDisplayPrice} from '@/lib/currency';
import {
  MASTER_STATUS_ACTIONS,
  MasterOpsApiError,
  fetchMasterOrders,
  updateMasterOrderStatus,
  type MasterOrderStatus,
  type MasterStatusUpdateInput,
  type MasterSubOrder
} from '@/lib/master-ops';
import {pickLocalized} from '@/lib/products';
import {useCurrency} from '@/lib/use-currency';

type StatusKey =
  | 'statusPaid'
  | 'statusPacked'
  | 'statusShipped'
  | 'statusDelivered'
  | 'statusCompleted'
  | 'statusReturnRequested'
  | 'statusRefunded'
  | 'statusCancelled'
  | 'statusUnknown';

const STATUS_KEYS: Record<string, StatusKey> = {
  paid: 'statusPaid',
  packed: 'statusPacked',
  shipped: 'statusShipped',
  delivered: 'statusDelivered',
  completed: 'statusCompleted',
  return_requested: 'statusReturnRequested',
  refunded: 'statusRefunded',
  cancelled: 'statusCancelled'
};

type ActionKey =
  | 'actionPack'
  | 'actionShip'
  | 'actionDeliver'
  | 'actionComplete'
  | 'actionCancel';

const ACTION_LABELS: Record<MasterOrderStatus, ActionKey> = {
  packed: 'actionPack',
  shipped: 'actionShip',
  delivered: 'actionDeliver',
  completed: 'actionComplete',
  cancelled: 'actionCancel'
};

const PRIMARY_BUTTON_STYLES =
  'min-h-11 rounded-lg bg-stone-900 dark:bg-stone-100 px-4 text-sm font-medium text-white dark:text-stone-900 hover:bg-stone-800 dark:hover:bg-stone-300 disabled:opacity-60';
const SECONDARY_BUTTON_STYLES =
  'min-h-11 rounded-lg border border-stone-300 dark:border-stone-700 px-3 text-sm font-medium text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800 disabled:opacity-60';
const INPUT_STYLES =
  'min-h-11 w-full rounded-lg border border-stone-300 dark:border-stone-700 px-3 text-sm text-stone-900 dark:text-stone-100';

function statusLabelKey(status: string): StatusKey {
  return STATUS_KEYS[status] ?? 'statusUnknown';
}

export function MasterOrdersPanel() {
  const t = useTranslations('MasterOps');
  const locale = useLocale();
  const {currency, rates} = useCurrency();
  const [orders, setOrders] = useState<MasterSubOrder[]>([]);
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [busyId, setBusyId] = useState<number | null>(null);
  const [actionError, setActionError] = useState<{
    id: number;
    key: 'statusError' | 'trackingRequired';
  } | null>(null);
  const [shippingId, setShippingId] = useState<number | null>(null);
  const [carrier, setCarrier] = useState('');
  const [trackingNumber, setTrackingNumber] = useState('');

  useEffect(() => {
    let cancelled = false;
    fetchMasterOrders().then(
      (items) => {
        if (!cancelled) {
          setOrders(items);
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

  const applyTransition = async (subOrderId: number, input: MasterStatusUpdateInput) => {
    setBusyId(subOrderId);
    setActionError(null);
    try {
      const updated = await updateMasterOrderStatus(subOrderId, input);
      setOrders((items) => items.map((item) => (item.id === updated.id ? updated : item)));
      setShippingId(null);
      setCarrier('');
      setTrackingNumber('');
    } catch (error) {
      const key =
        error instanceof MasterOpsApiError && error.status === 422 ? 'trackingRequired' : 'statusError';
      setActionError({id: subOrderId, key});
    } finally {
      setBusyId(null);
    }
  };

  const handleShip = async (event: FormEvent<HTMLFormElement>, subOrderId: number) => {
    event.preventDefault();
    const trimmedCarrier = carrier.trim();
    const trimmedNumber = trackingNumber.trim();
    if (trimmedCarrier === '' || trimmedNumber === '') {
      setActionError({id: subOrderId, key: 'trackingRequired'});
      return;
    }
    await applyTransition(subOrderId, {
      status: 'shipped',
      trackingCarrier: trimmedCarrier,
      trackingNumber: trimmedNumber
    });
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
  if (orders.length === 0) {
    return (
      <p className="rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 px-4 py-8 text-center text-sm text-stone-600 dark:text-stone-300">
        {t('ordersEmpty')}
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {orders.map((sub) => {
        const transitions = MASTER_STATUS_ACTIONS[sub.status] ?? [];
        const busy = busyId === sub.id;
        return (
          <article key={sub.id} className="rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900">
            <header className="flex flex-wrap items-start justify-between gap-2 border-b border-stone-200 dark:border-stone-800 px-4 py-3">
              <div className="min-w-0">
                <h2 className="text-sm font-semibold text-stone-900 dark:text-stone-100">
                  {t('orderNumber', {number: sub.order_number})}
                </h2>
                <p className="text-xs text-stone-500 dark:text-stone-400">
                  {t('customer')}: {sub.shipping_address.full_name ?? ''}
                </p>
              </div>
              <div className="flex flex-col items-start gap-1 sm:items-end">
                <span className="rounded-full border border-stone-300 dark:border-stone-700 px-2 py-0.5 text-xs font-medium text-stone-700 dark:text-stone-200">
                  {t(statusLabelKey(sub.status))}
                </span>
                <span className="text-sm font-semibold text-stone-900 dark:text-stone-100">
                  {formatDisplayPrice(sub.master_payout_amount, currency, rates, locale)}
                </span>
                <span className="text-xs text-stone-500 dark:text-stone-400">
                  {t('commission', {rate: sub.commission_rate})}
                </span>
              </div>
            </header>

            <ul className="divide-y divide-stone-100 dark:divide-stone-800">
              {sub.items.map((item) => (
                <li key={item.id} className="flex items-start justify-between gap-3 px-4 py-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-stone-900 dark:text-stone-100">
                      {pickLocalized(item.title_snapshot, locale) || `#${item.id}`}
                    </p>
                    <p className="truncate text-xs text-stone-500 dark:text-stone-400">
                      {pickLocalized(item.variant_snapshot.title, locale)}
                    </p>
                  </div>
                  <span className="shrink-0 text-xs font-medium text-stone-600 dark:text-stone-300">
                    ×{item.quantity}
                  </span>
                </li>
              ))}
            </ul>

            {(sub.tracking_carrier !== null || sub.tracking_number !== null) && (
              <div className="border-t border-stone-100 dark:border-stone-800 px-4 py-2 text-xs text-stone-600 dark:text-stone-300">
                <p className="font-medium text-stone-700 dark:text-stone-200">{t('tracking')}</p>
                {sub.tracking_carrier !== null && (
                  <p>
                    {t('trackingCarrierLabel')}: {sub.tracking_carrier}
                  </p>
                )}
                {sub.tracking_number !== null && (
                  <p>
                    {t('trackingNumberLabel')}:{' '}
                    <span className="font-mono">{sub.tracking_number}</span>
                  </p>
                )}
              </div>
            )}

            {transitions.length > 0 && (
              <footer className="flex flex-col gap-3 border-t border-stone-200 dark:border-stone-800 px-4 py-3">
                <div className="flex flex-wrap gap-2">
                  {transitions.map((next) => (
                    <button
                      key={next}
                      type="button"
                      disabled={busy}
                      aria-expanded={next === 'shipped' ? shippingId === sub.id : undefined}
                      onClick={() => {
                        if (next === 'shipped') {
                          setShippingId(shippingId === sub.id ? null : sub.id);
                          return;
                        }
                        void applyTransition(sub.id, {status: next});
                      }}
                      className={
                        next === 'cancelled' ? SECONDARY_BUTTON_STYLES : PRIMARY_BUTTON_STYLES
                      }
                    >
                      {busy ? t('actionSubmitting') : t(ACTION_LABELS[next])}
                    </button>
                  ))}
                </div>

                {shippingId === sub.id && (
                  <form
                    onSubmit={(event) => handleShip(event, sub.id)}
                    className="flex flex-col gap-2"
                  >
                    <p className="text-xs text-stone-600 dark:text-stone-300">{t('trackingHint')}</p>
                    <input
                      type="text"
                      value={carrier}
                      maxLength={128}
                      aria-label={t('trackingCarrierLabel')}
                      placeholder={t('trackingCarrierLabel')}
                      onChange={(event) => setCarrier(event.target.value)}
                      className={INPUT_STYLES}
                    />
                    <input
                      type="text"
                      value={trackingNumber}
                      maxLength={128}
                      aria-label={t('trackingNumberLabel')}
                      placeholder={t('trackingNumberLabel')}
                      onChange={(event) => setTrackingNumber(event.target.value)}
                      className={INPUT_STYLES}
                    />
                    <div>
                      <button type="submit" disabled={busy} className={PRIMARY_BUTTON_STYLES}>
                        {busy ? t('actionSubmitting') : t('actionShipSubmit')}
                      </button>
                    </div>
                  </form>
                )}

                {actionError?.id === sub.id && (
                  <p role="alert" className="text-xs text-red-700 dark:text-red-300">
                    {t(actionError.key)}
                  </p>
                )}
              </footer>
            )}
          </article>
        );
      })}
    </div>
  );
}
