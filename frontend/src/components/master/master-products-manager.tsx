'use client';

import {useEffect, useState} from 'react';
import {useLocale, useTranslations} from 'next-intl';
import {MasterProductForm} from '@/components/master/master-product-form';
import {Link} from '@/i18n/navigation';
import {canManageShop} from '@/lib/auth';
import {formatDisplayPrice} from '@/lib/currency';
import {
  deleteMasterProduct,
  fetchCategories,
  fetchMasterProducts,
  pickLocalized,
  resolveMediaUrl,
  type Category,
  type Product
} from '@/lib/products';
import {useAuthSession} from '@/lib/use-auth-session';
import {useCurrency} from '@/lib/use-currency';

type ViewMode = {kind: 'list'} | {kind: 'create'} | {kind: 'edit'; productId: number};

const SECONDARY_BUTTON_STYLES =
  'min-h-11 rounded-lg border border-stone-300 dark:border-stone-700 px-3 text-sm font-medium text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800';
const ALERT_STYLES = 'rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950 px-3 py-2 text-sm text-red-800 dark:text-red-200';

export function MasterProductsManager() {
  const t = useTranslations('MasterProducts');
  const {user, status} = useAuthSession();

  if (status === 'loading') {
    return (
      <p role="status" className="text-sm text-stone-600 dark:text-stone-300">
        {t('loading')}
      </p>
    );
  }
  if (status === 'guest' || user === null) {
    return (
      <div>
        <p className="text-sm text-stone-700 dark:text-stone-200">{t('loginRequired')}</p>
        <Link
          href="/login"
          className="mt-4 inline-flex min-h-11 items-center rounded-lg bg-stone-900 dark:bg-stone-100 px-4 text-sm font-medium text-white dark:text-stone-900 hover:bg-stone-800 dark:hover:bg-stone-300"
        >
          {t('toLogin')}
        </Link>
      </div>
    );
  }
  if (!canManageShop(user)) {
    return (
      <p role="alert" className="rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950 px-3 py-2 text-sm text-amber-900 dark:text-amber-200">
        {t('accessDenied')}
      </p>
    );
  }
  return <MasterProductsEditor />;
}

function MasterProductsEditor() {
  const t = useTranslations('MasterProducts');
  const locale = useLocale();
  const {currency, rates} = useCurrency();
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [view, setView] = useState<ViewMode>({kind: 'list'});
  const [deleteError, setDeleteError] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all([fetchMasterProducts(), fetchCategories().catch((): Category[] => [])]).then(
      ([items, loadedCategories]) => {
        if (!cancelled) {
          setProducts(items);
          setCategories(loadedCategories);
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

  const handleSaved = (saved: Product) => {
    setProducts((items) =>
      items.some((item) => item.id === saved.id)
        ? items.map((item) => (item.id === saved.id ? saved : item))
        : [saved, ...items]
    );
  };

  const handleDelete = async (productId: number) => {
    if (typeof window !== 'undefined' && !window.confirm(t('deleteConfirm'))) {
      return;
    }
    setDeleteError(false);
    setBusyId(productId);
    try {
      await deleteMasterProduct(productId);
      setProducts((items) => items.filter((item) => item.id !== productId));
      setView({kind: 'list'});
    } catch {
      setDeleteError(true);
    } finally {
      setBusyId(null);
    }
  };

  if (view.kind !== 'list') {
    const editing =
      view.kind === 'edit' ? products.find((item) => item.id === view.productId) ?? null : null;
    return (
      <MasterProductForm
        key={view.kind === 'edit' ? view.productId : 'create'}
        product={editing}
        categories={categories}
        onSaved={handleSaved}
        onCancel={() => setView({kind: 'list'})}
      />
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex justify-end">
        <button
          type="button"
          onClick={() => setView({kind: 'create'})}
          className="min-h-11 rounded-lg bg-stone-900 dark:bg-stone-100 px-4 text-sm font-medium text-white dark:text-stone-900 hover:bg-stone-800 dark:hover:bg-stone-300"
        >
          {t('newProduct')}
        </button>
      </div>

      {loadState === 'loading' && (
        <p role="status" className="text-sm text-stone-600 dark:text-stone-300">
          {t('loading')}
        </p>
      )}
      {loadState === 'error' && (
        <p role="alert" className={ALERT_STYLES}>
          {t('loadError')}
        </p>
      )}
      {deleteError && (
        <p role="alert" className={ALERT_STYLES}>
          {t('deleteError')}
        </p>
      )}

      {loadState === 'ready' && products.length === 0 && (
        <div className="rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 px-4 py-10 text-center">
          <p className="text-sm font-medium text-stone-900 dark:text-stone-100">{t('empty')}</p>
          <p className="mt-1 text-sm text-stone-600 dark:text-stone-300">{t('emptyHint')}</p>
        </div>
      )}

      {loadState === 'ready' && products.length > 0 && (
        <ul className="flex flex-col gap-3">
          {products.map((product) => {
            const title = pickLocalized(product.title, locale) || product.slug;
            const cover = product.images[0];
            return (
              <li
                key={product.id}
                className="flex flex-col gap-3 rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 p-3 sm:flex-row sm:items-center"
              >
                {cover === undefined ? (
                  <span className="block h-20 w-20 shrink-0 rounded-lg bg-stone-100 dark:bg-stone-800" aria-hidden="true" />
                ) : (
                  <img
                    src={resolveMediaUrl(cover.thumb_url)}
                    alt={title}
                    className="h-20 w-20 shrink-0 rounded-lg object-cover"
                  />
                )}
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="truncate text-sm font-medium text-stone-900 dark:text-stone-100">{title}</span>
                  <span className="truncate font-mono text-xs text-stone-500 dark:text-stone-400">{product.slug}</span>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-stone-600 dark:text-stone-300">
                    <span className="font-semibold text-stone-900 dark:text-stone-100">
                      {formatDisplayPrice(product.price, currency, rates, locale)}
                    </span>
                    <span>{t('stockBadge', {count: product.stock})}</span>
                    <span
                      className={`rounded-full border px-2 py-0.5 ${
                        product.is_published
                          ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-200'
                          : 'border-stone-200 dark:border-stone-800 bg-stone-50 dark:bg-stone-950 text-stone-600 dark:text-stone-300'
                      }`}
                    >
                      {product.is_published ? t('publishedBadge') : t('draftBadge')}
                    </span>
                  </div>
                </div>
                <div className="flex shrink-0 gap-2">
                  <button
                    type="button"
                    onClick={() => setView({kind: 'edit', productId: product.id})}
                    className={SECONDARY_BUTTON_STYLES}
                  >
                    {t('editTitle')}
                  </button>
                  <button
                    type="button"
                    disabled={busyId === product.id}
                    onClick={() => void handleDelete(product.id)}
                    className="min-h-11 rounded-lg border border-rose-300 dark:border-rose-800 px-3 text-sm font-medium text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950 disabled:opacity-60"
                  >
                    {busyId === product.id ? t('deleting') : t('delete')}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
