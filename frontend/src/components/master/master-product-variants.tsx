'use client';

import {useState} from 'react';
import {useLocale, useTranslations} from 'next-intl';
import type {LocalizedText} from '@/lib/auth';
import {formatPrice, pickLocalized, ProductApiError, type Product, type ProductVariant} from '@/lib/products';
import {createProductVariant, deleteProductVariant} from '@/lib/variants';

interface MasterProductVariantsProps {
  product: Product;
  onChanged: (product: Product) => void;
}

type VariantErrorKey =
  | 'variantSkuTaken'
  | 'variantInvalid'
  | 'variantStockLimit'
  | 'variantForbidden'
  | 'variantLastBlocked'
  | 'variantGenericError';

const INPUT_STYLES =
  'min-h-11 rounded-lg border border-stone-300 dark:border-stone-700 px-3 text-base text-stone-900 dark:text-stone-100 sm:text-sm';
const LABEL_STYLES = 'flex flex-col gap-1 text-sm font-medium text-stone-700 dark:text-stone-200';

interface VariantFormState {
  titleEn: string;
  titleDe: string;
  size: string;
  color: string;
  sku: string;
  price: string;
  compareAtPrice: string;
  stock: string;
}

const EMPTY_FORM: VariantFormState = {
  titleEn: '',
  titleDe: '',
  size: '',
  color: '',
  sku: '',
  price: '',
  compareAtPrice: '',
  stock: '1'
};

function mapVariantError(
  error: unknown,
  action: 'add' | 'remove',
  isUnique: boolean
): VariantErrorKey {
  if (!(error instanceof ProductApiError)) {
    return 'variantGenericError';
  }
  if (error.status === 403) {
    return 'variantForbidden';
  }
  if (error.status === 409) {
    return 'variantSkuTaken';
  }
  if (error.status === 400 || error.status === 422) {
    if (action === 'remove') {
      return 'variantLastBlocked';
    }
    return isUnique ? 'variantStockLimit' : 'variantInvalid';
  }
  return 'variantGenericError';
}

// Mirrors the backend sync_product_from_variants rule: min price, summed stock.
function summarizeVariants(
  variants: readonly ProductVariant[],
  fallback: Product
): {price: string; stock: number} {
  const first = variants[0];
  if (first === undefined) {
    return {price: fallback.price, stock: 0};
  }
  let minPrice = first.price;
  let totalStock = 0;
  for (const variant of variants) {
    if (Number(variant.price) < Number(minPrice)) {
      minPrice = variant.price;
    }
    totalStock += variant.stock;
  }
  return {price: minPrice, stock: totalStock};
}

export function MasterProductVariants({product, onChanged}: MasterProductVariantsProps) {
  const t = useTranslations('MasterProducts');
  const locale = useLocale();
  const [variants, setVariants] = useState<ProductVariant[]>(product.variants);
  const [form, setForm] = useState<VariantFormState>(EMPTY_FORM);
  const [isBusy, setIsBusy] = useState(false);
  const [errorKey, setErrorKey] = useState<VariantErrorKey | null>(null);

  const updateForm = (patch: Partial<VariantFormState>) => {
    setForm((state) => ({...state, ...patch}));
  };

  const applyVariants = (next: ProductVariant[]) => {
    setVariants(next);
    const summary = summarizeVariants(next, product);
    onChanged({...product, variants: next, price: summary.price, stock: summary.stock});
  };

  const handleAdd = async () => {
    setErrorKey(null);
    setIsBusy(true);
    try {
      const title: LocalizedText = {en: form.titleEn.trim()};
      const titleDe = form.titleDe.trim();
      if (titleDe !== '') {
        title.de = titleDe;
      }
      const attributes: Record<string, string> = {};
      if (form.size.trim() !== '') {
        attributes.size = form.size.trim();
      }
      if (form.color.trim() !== '') {
        attributes.color = form.color.trim();
      }
      const created = await createProductVariant(product.id, {
        sku: form.sku.trim() === '' ? null : form.sku.trim(),
        title,
        attributes,
        price: form.price.trim(),
        compare_at_price: form.compareAtPrice.trim() === '' ? null : form.compareAtPrice.trim(),
        stock: Number(form.stock),
        is_default: false,
        position: variants.length
      });
      applyVariants([...variants, created]);
      setForm(EMPTY_FORM);
    } catch (error) {
      setErrorKey(mapVariantError(error, 'add', product.is_unique));
    } finally {
      setIsBusy(false);
    }
  };

  const handleRemove = async (variantId: number) => {
    setErrorKey(null);
    setIsBusy(true);
    try {
      await deleteProductVariant(product.id, variantId);
      applyVariants(variants.filter((variant) => variant.id !== variantId));
    } catch (error) {
      setErrorKey(mapVariantError(error, 'remove', product.is_unique));
    } finally {
      setIsBusy(false);
    }
  };

  const canRemove = variants.length > 1;

  return (
    <section className="flex flex-col gap-3 border-t border-stone-200 dark:border-stone-800 pt-5">
      <h3 className="text-sm font-semibold text-stone-900 dark:text-stone-100">{t('variantsTitle')}</h3>
      <p className="text-xs text-stone-500 dark:text-stone-400">{t('variantsHint')}</p>

      {variants.length === 0 ? (
        <p className="text-sm text-stone-600 dark:text-stone-300">{t('variantsEmpty')}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {variants.map((variant) => {
            const label = pickLocalized(variant.title, locale) || `#${variant.id}`;
            const attributes = Object.entries(variant.attributes)
              .map(([key, value]) => `${key}: ${value}`)
              .join(' · ');
            return (
              <li
                key={variant.id}
                className="flex flex-col gap-2 rounded-lg border border-stone-200 dark:border-stone-800 p-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="flex flex-wrap items-center gap-2 text-sm font-medium text-stone-900 dark:text-stone-100">
                    {label}
                    {variant.is_default && (
                      <span className="rounded-full border border-stone-200 dark:border-stone-800 bg-stone-50 dark:bg-stone-950 px-2 py-0.5 text-xs font-medium text-stone-600 dark:text-stone-300">
                        {t('variantDefault')}
                      </span>
                    )}
                  </span>
                  {attributes !== '' && <span className="text-xs text-stone-600 dark:text-stone-300">{attributes}</span>}
                  <span className="text-xs text-stone-600 dark:text-stone-300">
                    {formatPrice(variant.price, locale)} · {t('stockBadge', {count: variant.stock})}
                    {variant.sku !== null && variant.sku !== '' && (
                      <>
                        {' · '}
                        <span className="font-mono">{variant.sku}</span>
                      </>
                    )}
                  </span>
                </div>
                <button
                  type="button"
                  disabled={isBusy || !canRemove}
                  title={canRemove ? undefined : t('variantLastBlocked')}
                  onClick={() => void handleRemove(variant.id)}
                  className="min-h-11 rounded-lg border border-stone-300 dark:border-stone-700 px-3 text-sm font-medium text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800 disabled:opacity-50"
                >
                  {t('variantRemove')}
                </button>
              </li>
            );
          })}
        </ul>
      )}

      <div className="flex flex-col gap-3 rounded-lg border border-stone-200 dark:border-stone-800 p-3">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className={LABEL_STYLES}>
            {t('variantTitleEn')}
            <input
              type="text"
              required
              maxLength={150}
              value={form.titleEn}
              onChange={(event) => updateForm({titleEn: event.target.value})}
              className={INPUT_STYLES}
            />
          </label>
          <label className={LABEL_STYLES}>
            {t('variantTitleDe')}
            <input
              type="text"
              maxLength={150}
              value={form.titleDe}
              onChange={(event) => updateForm({titleDe: event.target.value})}
              className={INPUT_STYLES}
            />
          </label>
          <label className={LABEL_STYLES}>
            {t('variantSize')}
            <input
              type="text"
              maxLength={50}
              value={form.size}
              onChange={(event) => updateForm({size: event.target.value})}
              className={INPUT_STYLES}
            />
          </label>
          <label className={LABEL_STYLES}>
            {t('variantColor')}
            <input
              type="text"
              maxLength={50}
              value={form.color}
              onChange={(event) => updateForm({color: event.target.value})}
              className={INPUT_STYLES}
            />
          </label>
          <label className={LABEL_STYLES}>
            {t('variantSku')}
            <input
              type="text"
              maxLength={64}
              value={form.sku}
              onChange={(event) => updateForm({sku: event.target.value})}
              className={`${INPUT_STYLES} font-mono`}
            />
          </label>
          <label className={LABEL_STYLES}>
            {t('variantPrice')}
            <input
              type="number"
              required
              min="0.01"
              step="0.01"
              inputMode="decimal"
              value={form.price}
              onChange={(event) => updateForm({price: event.target.value})}
              className={INPUT_STYLES}
            />
          </label>
          <label className={LABEL_STYLES}>
            {t('variantCompareAtPrice')}
            <input
              type="number"
              min="0.01"
              step="0.01"
              inputMode="decimal"
              value={form.compareAtPrice}
              onChange={(event) => updateForm({compareAtPrice: event.target.value})}
              className={INPUT_STYLES}
            />
          </label>
          <label className={LABEL_STYLES}>
            {t('variantStock')}
            <input
              type="number"
              required
              min="0"
              max={product.is_unique ? '1' : '9999'}
              step="1"
              inputMode="numeric"
              value={form.stock}
              onChange={(event) => updateForm({stock: event.target.value})}
              className={INPUT_STYLES}
            />
          </label>
        </div>
        <button
          type="button"
          disabled={isBusy || form.titleEn.trim() === '' || form.price.trim() === ''}
          onClick={() => void handleAdd()}
          className="min-h-11 rounded-lg bg-stone-900 dark:bg-stone-100 px-4 text-sm font-medium text-white dark:text-stone-900 hover:bg-stone-800 dark:hover:bg-stone-300 disabled:opacity-60 sm:self-start"
        >
          {isBusy ? t('variantAdding') : t('variantAdd')}
        </button>
      </div>

      {errorKey !== null && (
        <p role="alert" className="rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950 px-3 py-2 text-sm text-red-800 dark:text-red-200">
          {t(errorKey)}
        </p>
      )}
    </section>
  );
}
