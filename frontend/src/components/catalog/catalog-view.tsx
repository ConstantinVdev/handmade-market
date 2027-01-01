'use client';

import {useId, useState, type FormEvent} from 'react';
import {useLocale, useTranslations} from 'next-intl';
import {useRouter} from '@/i18n/navigation';
import {ProductCard} from '@/components/catalog/product-card';
import {pickLocalized, type Category, type Product} from '@/lib/products';

interface CatalogViewProps {
  categories: Category[];
  products: Product[];
  total: number;
  initialSearch: string;
  initialCategory: string;
  initialInStockOnly: boolean;
  initialOnSaleOnly: boolean;
  hasError: boolean;
}

const FIELD_STYLES =
  'min-h-11 rounded-lg border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-900 px-3 text-base text-stone-900 dark:text-stone-100 sm:text-sm';
const PRIMARY_BUTTON_STYLES =
  'min-h-11 rounded-lg bg-stone-900 dark:bg-stone-100 px-4 text-sm font-medium text-white dark:text-stone-900 hover:bg-stone-800 dark:hover:bg-stone-300';
const SECONDARY_BUTTON_STYLES =
  'min-h-11 rounded-lg border border-stone-300 dark:border-stone-700 px-4 text-sm font-medium text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800';
const CHECKBOX_STYLES = 'h-5 w-5 rounded border-stone-300 dark:border-stone-700';

interface FilterState {
  search: string;
  category: string;
  inStockOnly: boolean;
  onSaleOnly: boolean;
}

export function CatalogView({
  categories,
  products,
  total,
  initialSearch,
  initialCategory,
  initialInStockOnly,
  initialOnSaleOnly,
  hasError
}: CatalogViewProps) {
  const t = useTranslations('Catalog');
  const locale = useLocale();
  const router = useRouter();
  const searchId = useId();
  const categoryId = useId();

  const [search, setSearch] = useState(initialSearch);
  const [category, setCategory] = useState(initialCategory);
  const [inStockOnly, setInStockOnly] = useState(initialInStockOnly);
  const [onSaleOnly, setOnSaleOnly] = useState(initialOnSaleOnly);

  const applyFilters = (next: FilterState) => {
    const query = new URLSearchParams();
    const trimmed = next.search.trim();
    if (trimmed !== '') {
      query.set('search', trimmed);
    }
    if (next.category !== '') {
      query.set('category', next.category);
    }
    if (next.inStockOnly) {
      query.set('in_stock', '1');
    }
    if (next.onSaleOnly) {
      query.set('on_sale', '1');
    }
    const queryString = query.toString();
    router.push(queryString === '' ? '/' : `/?${queryString}`);
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    applyFilters({search, category, inStockOnly, onSaleOnly});
  };

  const handleReset = () => {
    setSearch('');
    setCategory('');
    setInStockOnly(false);
    setOnSaleOnly(false);
    router.push('/');
  };

  return (
    <div className="flex flex-col gap-6">
      <form
        onSubmit={handleSubmit}
        className="flex flex-col gap-3 rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 p-4 sm:flex-row sm:flex-wrap sm:items-end"
      >
        <label htmlFor={searchId} className="flex w-full flex-col gap-1 text-sm font-medium text-stone-700 dark:text-stone-200 sm:w-auto sm:flex-1">
          {t('searchLabel')}
          <input
            id={searchId}
            type="search"
            value={search}
            maxLength={120}
            placeholder={t('searchPlaceholder')}
            onChange={(event) => setSearch(event.target.value)}
            className={FIELD_STYLES}
          />
        </label>
        <label htmlFor={categoryId} className="flex w-full flex-col gap-1 text-sm font-medium text-stone-700 dark:text-stone-200 sm:w-48">
          {t('categoryLabel')}
          <select
            id={categoryId}
            value={category}
            onChange={(event) => setCategory(event.target.value)}
            className={FIELD_STYLES}
          >
            <option value="">{t('allCategories')}</option>
            {categories.map((item) => (
              <option key={item.id} value={item.slug}>
                {pickLocalized(item.name, locale) || item.slug}
              </option>
            ))}
          </select>
        </label>
        <label className="flex min-h-11 items-center gap-2 text-sm text-stone-700 dark:text-stone-200 sm:w-auto">
          <input
            type="checkbox"
            checked={inStockOnly}
            onChange={(event) => setInStockOnly(event.target.checked)}
            className={CHECKBOX_STYLES}
          />
          {t('inStockOnly')}
        </label>
        <label className="flex min-h-11 items-center gap-2 text-sm text-stone-700 dark:text-stone-200 sm:w-auto">
          <input
            type="checkbox"
            checked={onSaleOnly}
            onChange={(event) => setOnSaleOnly(event.target.checked)}
            className={CHECKBOX_STYLES}
          />
          {t('onSaleOnly')}
        </label>
        <div className="flex w-full gap-2 sm:w-auto">
          <button type="submit" className={`${PRIMARY_BUTTON_STYLES} flex-1 sm:flex-none`}>
            {t('searchSubmit')}
          </button>
          <button type="button" onClick={handleReset} className={`${SECONDARY_BUTTON_STYLES} flex-1 sm:flex-none`}>
            {t('reset')}
          </button>
        </div>
      </form>

      {hasError ? (
        <p role="alert" className="rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950 px-3 py-2 text-sm text-red-800 dark:text-red-200">
          {t('loadError')}
        </p>
      ) : (
        <>
          <p role="status" className="text-sm text-stone-600 dark:text-stone-300">
            {t('resultsCount', {count: total})}
          </p>
          {products.length === 0 ? (
            <p className="rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 px-4 py-10 text-center text-sm text-stone-600 dark:text-stone-300">
              {t('empty')}
            </p>
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {products.map((product) => (
                <ProductCard key={product.id} product={product} />
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
