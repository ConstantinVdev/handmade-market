'use client';

import {useLocale, useTranslations} from 'next-intl';
import {formatPrice} from '@/lib/products';
import type {Coupon} from '@/lib/promotions';
import type {PromotionsNamespace} from '@/components/promotions/coupon-create-form';

interface CouponListProps {
  namespace: PromotionsNamespace;
  coupons: readonly Coupon[];
}

function percentValue(value: string): string {
  const amount = Number(value);
  return Number.isFinite(amount) ? String(Number(amount.toFixed(2))) : value;
}

function formatDate(value: string, locale: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString(locale);
}

export function CouponList({namespace, coupons}: CouponListProps) {
  const t = useTranslations(namespace);
  const locale = useLocale();

  if (coupons.length === 0) {
    return (
      <p className="rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 px-4 py-8 text-center text-sm text-stone-600 dark:text-stone-300">
        {t('couponsEmpty')}
      </p>
    );
  }

  return (
    <ul className="flex flex-col gap-2">
      {coupons.map((coupon) => {
        const discount =
          coupon.discount_type === 'percent'
            ? t('couponPercentOff', {value: percentValue(coupon.discount_value)})
            : t('couponFixedOff', {value: formatPrice(coupon.discount_value, locale)});
        const usage =
          coupon.max_uses === null
            ? t('couponUsage', {used: coupon.used_count})
            : t('couponUsageLimited', {used: coupon.used_count, max: coupon.max_uses});
        const expiry =
          coupon.expires_at === null
            ? t('couponNoExpiry')
            : t('couponExpiresAt', {date: formatDate(coupon.expires_at, locale)});
        return (
          <li
            key={coupon.id}
            className="rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 px-4 py-3"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate font-mono text-sm font-semibold text-stone-900 dark:text-stone-100">
                  {coupon.code}
                </p>
                <p className="mt-1 text-sm text-stone-700 dark:text-stone-200">{discount}</p>
              </div>
              <span className="shrink-0 text-sm font-medium text-stone-900 dark:text-stone-100">{usage}</span>
            </div>
            <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-stone-500 dark:text-stone-400">
              {Number(coupon.min_order_amount) > 0 && (
                <span>{t('couponMinOrder', {amount: formatPrice(coupon.min_order_amount, locale)})}</span>
              )}
              <span>{expiry}</span>
            </p>
          </li>
        );
      })}
    </ul>
  );
}
