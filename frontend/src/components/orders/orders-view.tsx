'use client';

import {useEffect, useState} from 'react';
import {useLocale, useTranslations} from 'next-intl';
import {InvoiceButton} from '@/components/orders/invoice-button';
import {ReturnRequestForm} from '@/components/orders/return-request-form';
import {ReviewForm, type ReviewProduct} from '@/components/orders/review-form';
import {Link} from '@/i18n/navigation';
import {canRequestReturn} from '@/lib/admin-ops';
import {canDownloadInvoice, canReviewSubOrder} from '@/lib/reviews-account';
import {fetchMyOrders, type Order, type OrderItem} from '@/lib/cart';
import {formatDisplayPrice} from '@/lib/currency';
import {pickLocalized} from '@/lib/products';
import {useAuthSession} from '@/lib/use-auth-session';
import {useCurrency} from '@/lib/use-currency';

type LoadState = 'loading' | 'ready' | 'error';

type StatusKey =
  | 'statusPendingPayment'
  | 'statusPaid'
  | 'statusPartiallyShipped'
  | 'statusPacked'
  | 'statusShipped'
  | 'statusDelivered'
  | 'statusCompleted'
  | 'statusReturnRequested'
  | 'statusRefunded'
  | 'statusCancelled'
  | 'statusExpired'
  | 'statusUnknown';

const STATUS_KEYS: Record<string, StatusKey> = {
  pending_payment: 'statusPendingPayment',
  paid: 'statusPaid',
  partially_shipped: 'statusPartiallyShipped',
  packed: 'statusPacked',
  shipped: 'statusShipped',
  delivered: 'statusDelivered',
  completed: 'statusCompleted',
  return_requested: 'statusReturnRequested',
  refunded: 'statusRefunded',
  cancelled: 'statusCancelled',
  expired: 'statusExpired'
};

function statusLabelKey(status: string): StatusKey {
  return STATUS_KEYS[status] ?? 'statusUnknown';
}

function formatDate(value: string, locale: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return new Intl.DateTimeFormat(locale, {dateStyle: 'medium'}).format(date);
}

function shippingSummary(address: Record<string, string>): string {
  const street = [address.street, [address.postal_code, address.city].filter(Boolean).join(' ')]
    .filter((part) => part !== undefined && part !== '')
    .join(', ');
  return [address.full_name, street, address.country_code]
    .filter((part) => part !== undefined && part !== '')
    .join(', ');
}

function variantSummary(item: OrderItem, locale: string): string {
  const title = pickLocalized(item.variant_snapshot.title, locale);
  const attributes = Object.entries(item.variant_snapshot.attributes)
    .map(([key, value]) => `${key}: ${value}`)
    .join(' · ');
  return [title, attributes].filter((part) => part !== '').join(' · ');
}

function reviewableProducts(items: OrderItem[], locale: string): ReviewProduct[] {
  const products: ReviewProduct[] = [];
  for (const item of items) {
    if (item.product_id === null || products.some((product) => product.id === item.product_id)) {
      continue;
    }
    products.push({
      id: item.product_id,
      label: pickLocalized(item.title_snapshot, locale) || `#${item.id}`
    });
  }
  return products;
}

export function OrdersView() {
  const t = useTranslations('Orders');
  const tReviews = useTranslations('Reviews');
  const locale = useLocale();
  const {currency, rates} = useCurrency();
  const {status} = useAuthSession();
  const [orders, setOrders] = useState<Order[]>([]);
  const [loadState, setLoadState] = useState<LoadState>('loading');
  const [openReturnId, setOpenReturnId] = useState<number | null>(null);
  const [openReviewId, setOpenReviewId] = useState<number | null>(null);
  const [reviewedSubIds, setReviewedSubIds] = useState<number[]>([]);

  const handleReviewSubmitted = (subOrderId: number) => {
    setReviewedSubIds((previous) =>
      previous.includes(subOrderId) ? previous : [...previous, subOrderId]
    );
    setOpenReviewId(null);
  };

  useEffect(() => {
    if (status === 'loading') {
      return;
    }
    if (status === 'guest') {
      setOrders([]);
      setLoadState('ready');
      return;
    }
    const controller = new AbortController();
    setLoadState('loading');
    fetchMyOrders().then(
      (result) => {
        if (!controller.signal.aborted) {
          setOrders(result);
          setLoadState('ready');
        }
      },
      () => {
        if (!controller.signal.aborted) {
          setLoadState('error');
        }
      }
    );
    return () => controller.abort();
  }, [status]);

  const handleReturnRequested = (orderId: number, subOrderId: number) => {
    setOrders((items) =>
      items.map((order) =>
        order.id !== orderId
          ? order
          : {
              ...order,
              sub_orders: order.sub_orders.map((sub) =>
                sub.id !== subOrderId ? sub : {...sub, status: 'return_requested'}
              )
            }
      )
    );
    setOpenReturnId(null);
  };

  if (status === 'loading' || (status === 'authenticated' && loadState === 'loading')) {
    return (
      <p role="status" className="text-sm text-stone-600 dark:text-stone-300">
        {t('loading')}
      </p>
    );
  }

  if (status === 'guest') {
    return (
      <div className="rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950 px-4 py-6 text-center">
        <p className="text-sm font-medium text-amber-900 dark:text-amber-200">{t('guestNotice')}</p>
        <Link
          href="/login"
          className="mt-4 inline-flex min-h-11 items-center rounded-lg bg-stone-900 dark:bg-stone-100 px-4 text-sm font-medium text-white dark:text-stone-900 hover:bg-stone-800 dark:hover:bg-stone-300"
        >
          {t('toLogin')}
        </Link>
      </div>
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
      <div className="rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 px-4 py-10 text-center">
        <p className="text-sm font-medium text-stone-900 dark:text-stone-100">{t('empty')}</p>
        <p className="mt-1 text-sm text-stone-600 dark:text-stone-300">{t('emptyHint')}</p>
        <Link
          href="/"
          className="mt-4 inline-flex min-h-11 items-center rounded-lg bg-stone-900 dark:bg-stone-100 px-4 text-sm font-medium text-white dark:text-stone-900 hover:bg-stone-800 dark:hover:bg-stone-300"
        >
          {t('browseCatalog')}
        </Link>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {orders.map((order) => (
        <article key={order.id} className="rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900">
          <header className="flex flex-wrap items-start justify-between gap-2 border-b border-stone-200 dark:border-stone-800 px-4 py-3">
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-stone-900 dark:text-stone-100">
                {t('orderNumber', {number: order.order_number})}
              </h2>
              <p className="text-xs text-stone-500 dark:text-stone-400">
                {t('placedAt', {date: formatDate(order.created_at, locale)})}
              </p>
            </div>
            <div className="flex flex-col items-start gap-1 sm:items-end">
              <span className="rounded-full border border-stone-300 dark:border-stone-700 px-2 py-0.5 text-xs font-medium text-stone-700 dark:text-stone-200">
                {t(statusLabelKey(order.status))}
              </span>
              <span className="text-sm font-semibold text-stone-900 dark:text-stone-100">
                {formatDisplayPrice(order.total_amount, currency, rates, locale)}
              </span>
              {canDownloadInvoice(order.status, order.paid_at) && (
                <InvoiceButton orderId={order.id} />
              )}
            </div>
          </header>

          <div className="flex flex-col gap-3 px-4 py-3">
            <p className="text-xs text-stone-600 dark:text-stone-300">
              {t('payment')}: {order.payment_provider === 'paypal' ? 'PayPal' : 'Stripe'}
            </p>
            <p className="text-xs text-stone-600 dark:text-stone-300">
              {t('shippingTo')}: {shippingSummary(order.shipping_address)}
            </p>

            {order.sub_orders.map((sub) => (
              <section key={sub.id} className="rounded-lg border border-stone-200 dark:border-stone-800">
                <header className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-200 dark:border-stone-800 px-3 py-2">
                  <h3 className="text-sm font-medium text-stone-900 dark:text-stone-100">
                    {t('fromShop', {shop: sub.shop_name})}
                  </h3>
                  <span className="rounded-full bg-stone-100 dark:bg-stone-800 px-2 py-0.5 text-xs font-medium text-stone-700 dark:text-stone-200">
                    {t(statusLabelKey(sub.status))}
                  </span>
                </header>
                <ul className="divide-y divide-stone-100 dark:divide-stone-800">
                  {sub.items.map((item) => {
                    const variant = variantSummary(item, locale);
                    return (
                      <li key={item.id} className="flex items-start justify-between gap-3 px-3 py-2">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-stone-900 dark:text-stone-100">
                            {pickLocalized(item.title_snapshot, locale) || `#${item.id}`}
                          </p>
                          <p className="text-xs text-stone-500 dark:text-stone-400">
                            {(variant === '' ? '' : `${variant} · `) +
                              t('quantity', {count: item.quantity})}
                          </p>
                        </div>
                        <span className="shrink-0 text-sm font-semibold text-stone-900 dark:text-stone-100">
                          {formatDisplayPrice(item.line_total, currency, rates, locale)}
                        </span>
                      </li>
                    );
                  })}
                </ul>
                <footer className="flex items-center justify-between gap-2 border-t border-stone-200 dark:border-stone-800 px-3 py-2 text-xs">
                  <span className="text-stone-600 dark:text-stone-300">{t('subtotal')}</span>
                  <span className="font-semibold text-stone-900 dark:text-stone-100">
                    {formatDisplayPrice(sub.subtotal_amount, currency, rates, locale)}
                  </span>
                </footer>
                {(sub.tracking_number !== null || sub.tracking_carrier !== null) && (
                  <div className="border-t border-stone-100 dark:border-stone-800 px-3 py-2 text-xs text-stone-600 dark:text-stone-300">
                    <p className="font-medium text-stone-700 dark:text-stone-200">{t('tracking')}</p>
                    {sub.tracking_carrier !== null && (
                      <p>
                        {t('carrier')}: {sub.tracking_carrier}
                      </p>
                    )}
                    {sub.tracking_number !== null && (
                      <p>
                        {t('trackingNumber')}: <span className="font-mono">{sub.tracking_number}</span>
                      </p>
                    )}
                  </div>
                )}
                {canRequestReturn(sub.status) && openReturnId !== sub.id && (
                  <div className="border-t border-stone-100 dark:border-stone-800 px-3 py-2">
                    <button
                      type="button"
                      onClick={() => setOpenReturnId(sub.id)}
                      className="min-h-11 rounded-lg border border-stone-300 dark:border-stone-700 px-3 text-sm font-medium text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800"
                    >
                      {t('requestReturn')}
                    </button>
                  </div>
                )}
                {canRequestReturn(sub.status) && openReturnId === sub.id && (
                  <ReturnRequestForm
                    subOrderId={sub.id}
                    onRequested={() => handleReturnRequested(order.id, sub.id)}
                    onCancel={() => setOpenReturnId(null)}
                  />
                )}
                {sub.status === 'return_requested' && (
                  <p className="border-t border-stone-100 dark:border-stone-800 px-3 py-2 text-xs text-stone-600 dark:text-stone-300">
                    {t('returnRequestedStatus')}
                  </p>
                )}
                {canReviewSubOrder(sub.status) && !reviewedSubIds.includes(sub.id) && (
                  <div className="border-t border-stone-100 dark:border-stone-800 px-3 py-2">
                    {openReviewId === sub.id ? (
                      <ReviewForm
                        subOrderId={sub.id}
                        products={reviewableProducts(sub.items, locale)}
                        onSubmitted={() => handleReviewSubmitted(sub.id)}
                        onCancel={() => setOpenReviewId(null)}
                      />
                    ) : (
                      <button
                        type="button"
                        onClick={() => setOpenReviewId(sub.id)}
                        className="min-h-11 rounded-lg border border-stone-300 dark:border-stone-700 px-3 text-sm font-medium text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800"
                      >
                        {tReviews('reviewAction')}
                      </button>
                    )}
                  </div>
                )}
                {reviewedSubIds.includes(sub.id) && (
                  <p className="border-t border-stone-100 dark:border-stone-800 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-200">
                    {tReviews('submitted')}
                  </p>
                )}
              </section>
            ))}
          </div>
        </article>
      ))}
    </div>
  );
}
