'use client';

import {useLocale, useTranslations} from 'next-intl';
import {formatDisplayPrice} from '@/lib/currency';
import {formatPercentValue} from '@/lib/sales';
import {useCurrency} from '@/lib/use-currency';

export interface DiscountPriceProps {
  price: string;
  originalPrice?: string | null;
  discountPercent?: number | null;
  size?: 'sm' | 'lg';
}

const PRICE_STYLES: Record<'sm' | 'lg', string> = {
  sm: 'text-sm font-semibold text-stone-900 dark:text-stone-100',
  lg: 'text-2xl font-semibold text-stone-900 dark:text-stone-100'
};

export function DiscountPrice({
  price,
  originalPrice,
  discountPercent,
  size = 'sm'
}: DiscountPriceProps) {
  const t = useTranslations('Catalog');
  const locale = useLocale();
  const {currency, rates} = useCurrency();
  const original = originalPrice ?? null;
  const percent = discountPercent ?? 0;
  // The struck-through price only shows when the backend resolved a real discount.
  const hasDiscount = original !== null && percent > 0;

  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <span className={PRICE_STYLES[size]}>{formatDisplayPrice(price, currency, rates, locale)}</span>
      {hasDiscount && (
        <>
          <span className="rounded-full bg-red-600 px-2 py-0.5 text-xs font-semibold text-white dark:bg-red-500 dark:text-stone-950">
            {t('discountBadge', {percent: formatPercentValue(percent)})}
          </span>
          <span className="text-xs text-stone-500 line-through dark:text-stone-400 sm:text-sm">
            {formatDisplayPrice(original, currency, rates, locale)}
          </span>
        </>
      )}
    </span>
  );
}
