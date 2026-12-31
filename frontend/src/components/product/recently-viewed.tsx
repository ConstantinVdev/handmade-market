'use client';

import {useEffect, useState} from 'react';
import {useLocale, useTranslations} from 'next-intl';
import {Link} from '@/i18n/navigation';
import {readRecentlyViewedIds} from '@/lib/client-lists';
import {formatDisplayPrice} from '@/lib/currency';
import {
  fetchProductsByIds,
  pickLocalized,
  resolveMediaUrl,
  type Product
} from '@/lib/products';
import {useCurrency} from '@/lib/use-currency';

interface RecentlyViewedProps {
  excludeProductId: number;
}

export function RecentlyViewed({excludeProductId}: RecentlyViewedProps) {
  const t = useTranslations('Product');
  const locale = useLocale();
  const {currency, rates} = useCurrency();
  const [products, setProducts] = useState<Product[]>([]);

  useEffect(() => {
    const ids = readRecentlyViewedIds().filter((id) => id !== excludeProductId);
    if (ids.length === 0) {
      setProducts([]);
      return;
    }
    const controller = new AbortController();
    fetchProductsByIds(ids, controller.signal).then(
      (items) => setProducts(items.filter((item) => item.id !== excludeProductId)),
      () => {
        // The block stays hidden when the API or the request is unavailable.
      }
    );
    return () => controller.abort();
  }, [excludeProductId]);

  if (products.length === 0) {
    return null;
  }

  return (
    <section className="mt-10">
      <h2 className="text-base font-semibold text-stone-900 dark:text-stone-100 sm:text-lg">{t('recentlyViewed')}</h2>
      <ul className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
        {products.map((product) => {
          const title = pickLocalized(product.title, locale) || product.slug;
          const cover = product.images[0];
          return (
            <li key={product.id}>
              <Link
                href={`/products/${product.slug}`}
                className="flex h-full flex-col gap-1 rounded-lg border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 p-2 hover:border-stone-300 dark:hover:border-stone-600"
              >
                {cover === undefined ? (
                  <span className="block aspect-square w-full rounded bg-stone-100 dark:bg-stone-800" aria-hidden="true" />
                ) : (
                  <img
                    src={resolveMediaUrl(cover.thumb_url)}
                    alt={title}
                    loading="lazy"
                    className="aspect-square w-full rounded object-cover"
                  />
                )}
                <span className="line-clamp-2 text-xs font-medium text-stone-900 dark:text-stone-100">{title}</span>
                <span className="mt-auto text-xs text-stone-600 dark:text-stone-300">
                  {formatDisplayPrice(product.price, currency, rates, locale)}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
