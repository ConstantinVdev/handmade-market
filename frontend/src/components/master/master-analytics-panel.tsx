'use client';

import {useEffect, useState} from 'react';
import {useLocale, useTranslations} from 'next-intl';
import {Link} from '@/i18n/navigation';
import {formatDisplayPrice} from '@/lib/currency';
import {fetchMasterAnalytics, type MasterAnalytics} from '@/lib/master-ops';
import {pickLocalized} from '@/lib/products';
import {useCurrency} from '@/lib/use-currency';

const TILE_STYLES = 'rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 px-4 py-3';
const CELL_STYLES = 'px-3 py-2 text-right whitespace-nowrap';

export function MasterAnalyticsPanel() {
  const t = useTranslations('MasterOps');
  const locale = useLocale();
  const {currency, rates} = useCurrency();
  const [analytics, setAnalytics] = useState<MasterAnalytics | null>(null);
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'error'>('loading');

  useEffect(() => {
    let cancelled = false;
    fetchMasterAnalytics().then(
      (result) => {
        if (!cancelled) {
          setAnalytics(result);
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

  if (loadState === 'error') {
    return (
      <p role="alert" className="rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950 px-3 py-2 text-sm text-red-800 dark:text-red-200">
        {t('loadError')}
      </p>
    );
  }
  if (analytics === null) {
    return (
      <p role="status" className="text-sm text-stone-600 dark:text-stone-300">
        {t('loading')}
      </p>
    );
  }

  const tiles = [
    {key: 'analyticsViews', value: String(analytics.total_views)},
    {key: 'analyticsLikes', value: String(analytics.total_likes)},
    {key: 'analyticsCartAdds', value: String(analytics.total_cart_adds)},
    {key: 'analyticsOrders', value: String(analytics.total_orders)},
    {key: 'analyticsRevenue', value: formatDisplayPrice(analytics.total_revenue, currency, rates, locale)},
    {key: 'analyticsConversion', value: t('conversionValue', {value: analytics.conversion_rate})}
  ] as const;

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {tiles.map((tile) => (
          <div key={tile.key} className={TILE_STYLES}>
            <p className="text-xs text-stone-500 dark:text-stone-400">{t(tile.key)}</p>
            <p className="mt-1 text-base font-semibold text-stone-900 dark:text-stone-100">{tile.value}</p>
          </div>
        ))}
      </div>

      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-semibold text-stone-900 dark:text-stone-100">{t('productsTitle')}</h2>
        {analytics.products.length === 0 ? (
          <p className="rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 px-4 py-6 text-center text-sm text-stone-600 dark:text-stone-300">
            {t('productsEmpty')}
          </p>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900">
            <table className="w-full min-w-[36rem] text-left text-sm">
              <thead className="border-b border-stone-200 dark:border-stone-800 text-xs uppercase text-stone-500 dark:text-stone-400">
                <tr>
                  <th scope="col" className="px-3 py-2 font-medium">{t('columnProduct')}</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">{t('columnViews')}</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">{t('columnLikes')}</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">{t('columnCartAdds')}</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">{t('columnUnitsSold')}</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">{t('columnRevenue')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100 dark:divide-stone-800">
                {analytics.products.map((row) => (
                  <tr key={row.product_id}>
                    <td className="px-3 py-2">
                      <Link
                        href={`/products/${row.slug}`}
                        className="font-medium text-stone-900 dark:text-stone-100 underline-offset-2 hover:underline"
                      >
                        {pickLocalized(row.title, locale) || row.slug}
                      </Link>
                    </td>
                    <td className={CELL_STYLES}>{row.views_count}</td>
                    <td className={CELL_STYLES}>{row.likes_count}</td>
                    <td className={CELL_STYLES}>{row.cart_adds_count}</td>
                    <td className={CELL_STYLES}>{row.units_sold}</td>
                    <td className={`${CELL_STYLES} font-medium`}>
                      {formatDisplayPrice(row.revenue, currency, rates, locale)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
