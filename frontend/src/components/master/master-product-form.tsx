'use client';

import {useState, type FormEvent} from 'react';
import {useLocale, useTranslations} from 'next-intl';
import type {LocalizedText} from '@/lib/auth';
import {
  ProductApiError,
  createMasterProduct,
  pickLocalized,
  updateMasterProduct,
  type Category,
  type MasterProductInput,
  type Product
} from '@/lib/products';
import {MasterProductImages} from '@/components/master/master-product-images';
import {MasterProductVariants} from '@/components/master/master-product-variants';

type TextLanguage = 'en' | 'de';
type SaveErrorKey = 'slugTaken' | 'invalidInput' | 'forbidden' | 'shopRequired' | 'genericError';

const TEXT_LANGUAGES: readonly TextLanguage[] = ['en', 'de'];
const INPUT_STYLES =
  'min-h-11 rounded-lg border border-stone-300 dark:border-stone-700 px-3 text-base text-stone-900 dark:text-stone-100 sm:text-sm';
const LABEL_STYLES = 'flex flex-col gap-1 text-sm font-medium text-stone-700 dark:text-stone-200';
const CHECKBOX_ROW_STYLES = 'flex min-h-11 items-center gap-2 text-sm text-stone-700 dark:text-stone-200';

interface FormState {
  slug: string;
  title: Record<TextLanguage, string>;
  description: Record<TextLanguage, string>;
  categoryId: string;
  price: string;
  vatRate: string;
  stock: string;
  isUnique: boolean;
  isPublished: boolean;
}

function toLocalizedFields(value: LocalizedText): Record<TextLanguage, string> {
  return {en: value.en ?? '', de: value.de ?? ''};
}

function fromLocalizedFields(value: Record<TextLanguage, string>): LocalizedText {
  const result: LocalizedText = {};
  for (const language of TEXT_LANGUAGES) {
    const trimmed = value[language].trim();
    if (trimmed !== '') {
      result[language] = trimmed;
    }
  }
  return result;
}

function toFormState(product: Product | null): FormState {
  if (product === null) {
    return {
      slug: '',
      title: {en: '', de: ''},
      description: {en: '', de: ''},
      categoryId: '',
      price: '',
      vatRate: '19.00',
      stock: '1',
      isUnique: true,
      isPublished: true
    };
  }
  return {
    slug: product.slug,
    title: toLocalizedFields(product.title),
    description: toLocalizedFields(product.description),
    categoryId: product.category_id === null ? '' : String(product.category_id),
    price: product.price,
    vatRate: product.vat_rate,
    stock: String(product.stock),
    isUnique: product.is_unique,
    isPublished: product.is_published
  };
}

function mapSaveError(error: unknown): SaveErrorKey {
  if (!(error instanceof ProductApiError)) {
    return 'genericError';
  }
  if (error.status === 409) {
    return 'slugTaken';
  }
  if (error.status === 403) {
    return 'forbidden';
  }
  if (error.status === 404) {
    return 'shopRequired';
  }
  if (error.status === 400 || error.status === 422) {
    return 'invalidInput';
  }
  return 'genericError';
}

interface MasterProductFormProps {
  product: Product | null;
  categories: Category[];
  onSaved: (product: Product) => void;
  onCancel: () => void;
}

export function MasterProductForm({product, categories, onSaved, onCancel}: MasterProductFormProps) {
  const t = useTranslations('MasterProducts');
  const locale = useLocale();
  const [current, setCurrent] = useState<Product | null>(product);
  const [form, setForm] = useState<FormState>(() => toFormState(product));
  const [activeLanguage, setActiveLanguage] = useState<TextLanguage>('en');
  const [isSaving, setIsSaving] = useState(false);
  const [isSaved, setIsSaved] = useState(false);
  const [errorKey, setErrorKey] = useState<SaveErrorKey | null>(null);

  const updateForm = (patch: Partial<FormState>) => {
    setForm((state) => ({...state, ...patch}));
    setIsSaved(false);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setErrorKey(null);
    setIsSaved(false);
    setIsSaving(true);
    const input: MasterProductInput = {
      slug: form.slug.trim(),
      title: fromLocalizedFields(form.title),
      description: fromLocalizedFields(form.description),
      category_id: form.categoryId === '' ? null : Number(form.categoryId),
      price: form.price.trim(),
      vat_rate: form.vatRate.trim(),
      stock: Number(form.stock),
      is_unique: form.isUnique,
      is_published: form.isPublished
    };
    try {
      const saved =
        current === null
          ? await createMasterProduct(input)
          : await updateMasterProduct(current.id, input);
      setCurrent(saved);
      setForm(toFormState(saved));
      setIsSaved(true);
      onSaved(saved);
    } catch (error) {
      setErrorKey(mapSaveError(error));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="flex flex-col gap-5 rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 p-4 sm:p-6"
    >
      <h2 className="text-lg font-semibold text-stone-900 dark:text-stone-100">
        {current === null ? t('createTitle') : t('editTitle')}
      </h2>

      <label className={LABEL_STYLES}>
        {t('slugLabel')}
        <input
          type="text"
          required
          minLength={3}
          maxLength={150}
          pattern="^[a-z0-9]+(?:-[a-z0-9]+)*$"
          value={form.slug}
          onChange={(event) => updateForm({slug: event.target.value})}
          className={`${INPUT_STYLES} font-mono`}
        />
        <span className="text-xs font-normal text-stone-500 dark:text-stone-400">{t('slugHint')}</span>
      </label>

      <div className="flex flex-col gap-3">
        <div role="tablist" aria-label={t('textLanguageLabel')} className="flex gap-1">
          {TEXT_LANGUAGES.map((language) => (
            <button
              key={language}
              type="button"
              role="tab"
              aria-selected={activeLanguage === language}
              onClick={() => setActiveLanguage(language)}
              className={`min-h-11 rounded-lg px-3 text-sm font-medium ${
                activeLanguage === language
                  ? 'bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900'
                  : 'border border-stone-300 dark:border-stone-700 text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800'
              }`}
            >
              {language === 'en' ? t('tabEn') : t('tabDe')}
            </button>
          ))}
        </div>

        <label className={LABEL_STYLES}>
          {t('titleLabel')}
          <input
            type="text"
            required={activeLanguage === 'en'}
            maxLength={150}
            value={form.title[activeLanguage]}
            onChange={(event) =>
              updateForm({title: {...form.title, [activeLanguage]: event.target.value}})
            }
            className={INPUT_STYLES}
          />
        </label>

        <label className={LABEL_STYLES}>
          {t('descriptionLabel')}
          <textarea
            rows={5}
            maxLength={4000}
            value={form.description[activeLanguage]}
            onChange={(event) =>
              updateForm({description: {...form.description, [activeLanguage]: event.target.value}})
            }
            className={`${INPUT_STYLES} py-2`}
          />
        </label>
      </div>

      <label className={LABEL_STYLES}>
        {t('categoryLabel')}
        <select
          value={form.categoryId}
          onChange={(event) => updateForm({categoryId: event.target.value})}
          className={INPUT_STYLES}
        >
          <option value="">{t('noCategory')}</option>
          {categories.map((category) => (
            <option key={category.id} value={String(category.id)}>
              {pickLocalized(category.name, locale) || category.slug}
            </option>
          ))}
        </select>
      </label>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <label className={LABEL_STYLES}>
          {t('priceLabel')}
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
          {t('vatRateLabel')}
          <input
            type="number"
            required
            min="0"
            max="100"
            step="0.01"
            inputMode="decimal"
            value={form.vatRate}
            onChange={(event) => updateForm({vatRate: event.target.value})}
            className={INPUT_STYLES}
          />
        </label>
        <label className={LABEL_STYLES}>
          {t('stockLabel')}
          <input
            type="number"
            required
            min="0"
            max={form.isUnique ? '1' : '9999'}
            step="1"
            inputMode="numeric"
            value={form.stock}
            onChange={(event) => updateForm({stock: event.target.value})}
            className={INPUT_STYLES}
          />
        </label>
      </div>

      <div className="flex flex-col gap-2">
        <label className={CHECKBOX_ROW_STYLES}>
          <input
            type="checkbox"
            checked={form.isUnique}
            onChange={(event) => {
              const isUnique = event.target.checked;
              updateForm({
                isUnique,
                stock: isUnique && Number(form.stock) > 1 ? '1' : form.stock
              });
            }}
            className="h-5 w-5 rounded border-stone-300 dark:border-stone-700"
          />
          {t('isUniqueLabel')}
        </label>
        <label className={CHECKBOX_ROW_STYLES}>
          <input
            type="checkbox"
            checked={form.isPublished}
            onChange={(event) => updateForm({isPublished: event.target.checked})}
            className="h-5 w-5 rounded border-stone-300 dark:border-stone-700"
          />
          {t('isPublishedLabel')}
        </label>
      </div>

      {isSaved && (
        <p role="status" className="rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950 px-3 py-2 text-sm text-emerald-900 dark:text-emerald-100">
          {t('saved')}
        </p>
      )}
      {errorKey !== null && (
        <p role="alert" className="rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950 px-3 py-2 text-sm text-red-800 dark:text-red-200">
          {t(errorKey)}
        </p>
      )}

      <div className="flex flex-col gap-2 sm:flex-row">
        <button
          type="submit"
          disabled={isSaving}
          className="min-h-11 rounded-lg bg-stone-900 dark:bg-stone-100 px-4 text-sm font-medium text-white dark:text-stone-900 hover:bg-stone-800 dark:hover:bg-stone-300 disabled:opacity-60 sm:flex-1"
        >
          {isSaving ? t('saving') : t('save')}
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="min-h-11 rounded-lg border border-stone-300 dark:border-stone-700 px-4 text-sm font-medium text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800"
        >
          {t('backToList')}
        </button>
      </div>

      {current === null ? (
        <>
          <p className="text-xs text-stone-500 dark:text-stone-400">{t('saveBeforeImages')}</p>
          <p className="text-xs text-stone-500 dark:text-stone-400">{t('variantsSaveBefore')}</p>
        </>
      ) : (
        <>
          <MasterProductImages
            product={current}
            onChanged={(next) => {
              setCurrent(next);
              onSaved(next);
            }}
          />
          <MasterProductVariants
            product={current}
            onChanged={(next) => {
              setCurrent(next);
              onSaved(next);
            }}
          />
        </>
      )}
    </form>
  );
}

