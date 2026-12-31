'use client';

import {useEffect, useMemo, useRef, useState} from 'react';
import {useLocale, useTranslations} from 'next-intl';
import {Link} from '@/i18n/navigation';
import {CheckoutForm} from '@/components/cart/checkout-form';
import {PromotionCodesPanel, type AppliedPromoCodes} from '@/components/cart/promotion-codes-panel';
import {buildCartLines, centsToAmount, groupCartItemsByShop, toCents} from '@/lib/cart';
import {formatDisplayPrice} from '@/lib/currency';
import {MAX_BATCH_IDS, fetchProductsByIds, type Product} from '@/lib/products';
import {useCart} from '@/lib/use-cart';
import {useCurrency} from '@/lib/use-currency';

type LoadState = 'loading' | 'ready' | 'error';

const QUANTITY_BUTTON_STYLES =
  'inline-flex h-9 w-9 items-center justify-center rounded-lg border border-stone-300 dark:border-stone-700 text-base font-medium text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800 disabled:cursor-not-allowed disabled:text-stone-300 dark:disabled:text-stone-600';

export function CartView() {
  const t = useTranslations('Cart');
  const locale = useLocale();
  const {currency, rates} = useCurrency();
  const {items, ready, updateQuantity, remove, clear} = useCart();
  const [products, setProducts] = useState<Product[]>([]);
  const [loadState, setLoadState] = useState<LoadState>('loading');
  const [promoCodes, setPromoCodes] = useState<AppliedPromoCodes>({
    couponCode: '',
    giftCardCode: ''
  });
  const cacheRef = useRef<Map<number, Product>>(new Map());

  useEffect(() => {
    if (!ready) {
      return;
    }
    if (items.length === 0) {
      setProducts([]);
      setLoadState('ready');
      return;
    }
    const cached = cacheRef.current;
    const missing = [...new Set(items.map((item) => item.productId))].filter(
      (id) => !cached.has(id)
    );
    if (missing.length === 0) {
      setProducts([...cached.values()]);
      setLoadState('ready');
      return;
    }
    const controller = new AbortController();
    // The by-ids endpoint accepts at most MAX_BATCH_IDS ids per request.
    const batches: number[][] = [];
    for (let index = 0; index < missing.length; index += MAX_BATCH_IDS) {
      batches.push(missing.slice(index, index + MAX_BATCH_IDS));
    }
    setLoadState('loading');
    Promise.all(batches.map((batch) => fetchProductsByIds(batch, controller.signal))).then(
      (results) => {
        for (const product of results.flat()) {
          cached.set(product.id, product);
        }
        setProducts([...cached.values()]);
        setLoadState('ready');
      },
      () => {
        if (!controller.signal.aborted) {
          setLoadState('error');
        }
      }
    );
    return () => controller.abort();
  }, [items, ready]);

  const lines = useMemo(() => buildCartLines(items, products, locale), [items, products, locale]);
  const grouped = useMemo(() => groupCartItemsByShop(lines), [lines]);
  const hasUnavailable = loadState === 'ready' && lines.length < items.length;

  if (!ready) {
    return (
      <p role="status" className="text-sm text-stone-600 dark:text-stone-300">
        {t('loading')}
      </p>
    );
  }

  if (items.length === 0) {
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

  return (
    <div className="flex flex-col gap-6">
      {hasUnavailable && (
        <p className="rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950 px-3 py-2 text-sm text-amber-900 dark:text-amber-200">
          {t('unavailable')}
        </p>
      )}

      <p role="status" className="text-sm text-stone-600 dark:text-stone-300">
        {t('itemCount', {count: grouped.itemCount})}
      </p>

      <div className="flex flex-col gap-4">
        {grouped.shops.map((shop) => (
          <section key={shop.shopSlug} className="rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900">
            <header className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-200 dark:border-stone-800 px-4 py-3">
              <h2 className="text-sm font-semibold text-stone-900 dark:text-stone-100">
                {t('shopGroupLabel', {shop: shop.shopName})}
              </h2>
              <span className="text-xs text-stone-500 dark:text-stone-400">
                {t('itemCount', {count: shop.itemCount})}
              </span>
            </header>
            <ul className="divide-y divide-stone-100 dark:divide-stone-800">
              {shop.items.map((line) => (
                <li key={line.variantId} className="flex gap-3 px-4 py-3">
                  <Link
                    href={`/products/${line.productSlug}`}
                    className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-stone-100 dark:bg-stone-800"
                  >
                    {line.imageUrl !== null && (
                      <img
                        src={line.imageUrl}
                        alt={line.title}
                        loading="lazy"
                        className="h-full w-full object-cover"
                      />
                    )}
                  </Link>
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <Link
                      href={`/products/${line.productSlug}`}
                      className="truncate text-sm font-medium text-stone-900 dark:text-stone-100 hover:underline"
                    >
                      {line.title}
                    </Link>
                    {line.variantLabel !== '' && (
                      <p className="truncate text-xs text-stone-500 dark:text-stone-400">{line.variantLabel}</p>
                    )}
                    <p className="text-sm text-stone-700 dark:text-stone-200">
                      {formatDisplayPrice(line.unitPrice, currency, rates, locale)}
                    </p>
                    <div className="mt-1 flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        aria-label={t('decreaseQuantity')}
                        onClick={() => updateQuantity(line.variantId, line.quantity - 1)}
                        className={QUANTITY_BUTTON_STYLES}
                      >
                        −
                      </button>
                      <span
                        aria-label={t('quantityLabel')}
                        className="min-w-6 text-center text-sm font-medium text-stone-900 dark:text-stone-100"
                      >
                        {line.quantity}
                      </span>
                      <button
                        type="button"
                        aria-label={t('increaseQuantity')}
                        disabled={line.quantity >= line.maxStock}
                        onClick={() => updateQuantity(line.variantId, line.quantity + 1)}
                        className={QUANTITY_BUTTON_STYLES}
                      >
                        +
                      </button>
                      <button
                        type="button"
                        onClick={() => remove(line.variantId)}
                        className="min-h-9 rounded-lg px-2 text-sm font-medium text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950"
                      >
                        {t('removeItem')}
                      </button>
                    </div>
                    {line.quantity >= line.maxStock && (
                      <p className="text-xs text-amber-700 dark:text-amber-300">{t('stockLimit', {count: line.maxStock})}</p>
                    )}
                  </div>
                  <span className="shrink-0 text-sm font-semibold text-stone-900 dark:text-stone-100">
                    {formatDisplayPrice(
                      centsToAmount(toCents(line.unitPrice) * line.quantity),
                      currency,
                      rates,
                      locale
                    )}
                  </span>
                </li>
              ))}
            </ul>
            <footer className="flex items-center justify-between gap-2 border-t border-stone-200 dark:border-stone-800 px-4 py-3 text-sm">
              <span className="text-stone-600 dark:text-stone-300">{t('shopSubtotal')}</span>
              <span className="font-semibold text-stone-900 dark:text-stone-100">
                {formatDisplayPrice(shop.subtotal, currency, rates, locale)}
              </span>
            </footer>
          </section>
        ))}
      </div>

      <div className="rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 px-4 py-4">
        <div className="flex items-center justify-between gap-2">
          <span className="text-base font-semibold text-stone-900 dark:text-stone-100">{t('orderTotal')}</span>
          <span className="text-lg font-semibold text-stone-900 dark:text-stone-100">
            {formatDisplayPrice(grouped.total, currency, rates, locale)}
          </span>
        </div>
        <p className="mt-1 text-xs text-stone-500 dark:text-stone-400">{t('eurNotice')}</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Link
            href="/"
            className="inline-flex min-h-11 items-center rounded-lg border border-stone-300 dark:border-stone-700 px-4 text-sm font-medium text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800"
          >
            {t('keepShopping')}
          </Link>
          <button
            type="button"
            onClick={clear}
            className="min-h-11 rounded-lg border border-stone-300 dark:border-stone-700 px-4 text-sm font-medium text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800"
          >
            {t('clearCart')}
          </button>
        </div>
      </div>

      {lines.length > 0 && (
        <PromotionCodesPanel lines={lines} onAppliedChange={setPromoCodes} />
      )}

      {lines.length > 0 && (
        <CheckoutForm
          lines={lines}
          couponCode={promoCodes.couponCode}
          giftCardCode={promoCodes.giftCardCode}
          onCheckoutStarted={clear}
        />
      )}
    </div>
  );
}
