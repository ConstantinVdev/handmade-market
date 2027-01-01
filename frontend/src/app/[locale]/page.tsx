import {hasLocale} from 'next-intl';
import {getTranslations, setRequestLocale} from 'next-intl/server';
import {ApiStatus} from '@/components/api-status';
import {CatalogView} from '@/components/catalog/catalog-view';
import {routing} from '@/i18n/routing';
import {fetchCategories, fetchProducts, type Category, type ProductList} from '@/lib/products';

type HomePageProps = {
  params: Promise<{locale: string}>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

const PAGE_SIZE = 24;

function firstValue(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] ?? '' : value ?? '').trim();
}

export default async function HomePage({params, searchParams}: HomePageProps) {
  const {locale} = await params;
  const query = await searchParams;
  setRequestLocale(hasLocale(routing.locales, locale) ? locale : routing.defaultLocale);
  const t = await getTranslations('Catalog');

  const search = firstValue(query.search).slice(0, 120);
  const category = firstValue(query.category);
  const inStockOnly = firstValue(query.in_stock) === '1';
  const onSaleOnly = firstValue(query.on_sale) === '1';

  let categories: Category[] = [];
  let list: ProductList = {items: [], total: 0, limit: PAGE_SIZE, offset: 0};
  let hasError = false;
  try {
    const [loadedCategories, loadedList] = await Promise.all([
      fetchCategories(),
      fetchProducts({
        search, categorySlug: category, inStockOnly, onSaleOnly, limit: PAGE_SIZE
      })
    ]);
    categories = loadedCategories;
    list = loadedList;
  } catch {
    hasError = true;
  }

  return (
    <section className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6 sm:py-12">
      <h1 className="text-2xl font-semibold tracking-tight text-stone-900 dark:text-stone-100 sm:text-3xl">{t('title')}</h1>
      <p className="mt-2 text-sm text-stone-700 dark:text-stone-200 sm:text-base">{t('subtitle')}</p>
      <div className="mt-6">
        <CatalogView
          key={`${search}|${category}|${inStockOnly ? '1' : '0'}|${onSaleOnly ? '1' : '0'}`}
          categories={categories}
          products={list.items}
          total={list.total}
          initialSearch={search}
          initialCategory={category}
          initialInStockOnly={inStockOnly}
          initialOnSaleOnly={onSaleOnly}
          hasError={hasError}
        />
      </div>
      <ApiStatus />
    </section>
  );
}
