'use client';

import {useEffect, useRef, useState} from 'react';
import {useTranslations} from 'next-intl';
import {ProductCard} from '@/components/catalog/product-card';
import {Link} from '@/i18n/navigation';
import {MAX_BATCH_IDS, fetchProductsByIds, type Product} from '@/lib/products';
import {useWishlist} from '@/lib/use-wishlist';

type LoadState = 'loading' | 'ready' | 'error';

function chunk(ids: readonly number[], size: number): number[][] {
  const batches: number[][] = [];
  for (let index = 0; index < ids.length; index += size) {
    batches.push(ids.slice(index, index + size) as number[]);
  }
  return batches;
}

export function WishlistView() {
  const t = useTranslations('Wishlist');
  const {ids, mode} = useWishlist();
  const [products, setProducts] = useState<Product[]>([]);
  const [loadState, setLoadState] = useState<LoadState>('loading');
  const cacheRef = useRef<Map<number, Product>>(new Map());

  useEffect(() => {
    if (mode === 'loading') {
      return;
    }
    const cached = cacheRef.current;
    const ordered = () =>
      ids.map((id) => cached.get(id)).filter((item): item is Product => item !== undefined);

    if (ids.length === 0) {
      setProducts([]);
      setLoadState('ready');
      return;
    }
    const missing = ids.filter((id) => !cached.has(id));
    if (missing.length === 0) {
      setProducts(ordered());
      setLoadState('ready');
      return;
    }

    const controller = new AbortController();
    // The by-ids endpoint accepts at most MAX_BATCH_IDS ids per request.
    const batches = chunk(missing, MAX_BATCH_IDS);
    Promise.all(batches.map((batch) => fetchProductsByIds(batch, controller.signal))).then(
      (results) => {
        for (const item of results.flat()) {
          cached.set(item.id, item);
        }
        setProducts(ordered());
        setLoadState('ready');
      },
      () => {
        if (!controller.signal.aborted) {
          setLoadState('error');
        }
      }
    );
    return () => controller.abort();
  }, [ids, mode]);

  if (mode === 'loading' || loadState === 'loading') {
    return (
      <p role="status" className="text-sm text-stone-600 dark:text-stone-300">
        {t('loading')}
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {mode === 'guest' && (
        <p className="rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950 px-3 py-2 text-sm text-amber-900 dark:text-amber-200">
          {t('guestNotice')}
        </p>
      )}

      {loadState === 'error' && (
        <p role="alert" className="rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950 px-3 py-2 text-sm text-red-800 dark:text-red-200">
          {t('loadError')}
        </p>
      )}

      {loadState === 'ready' && products.length === 0 && (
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
      )}

      {loadState === 'ready' && products.length > 0 && (
        <>
          <p role="status" className="text-sm text-stone-600 dark:text-stone-300">
            {t('itemCount', {count: products.length})}
          </p>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {products.map((product) => (
              <ProductCard key={product.id} product={product} />
            ))}
          </div>
        </>
      )}
    </div>
  );
}
