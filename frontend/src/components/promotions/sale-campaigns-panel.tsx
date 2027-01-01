'use client';

import {useEffect, useState, type FormEvent} from 'react';
import {useLocale, useTranslations} from 'next-intl';
import type {PromotionsNamespace} from '@/components/promotions/coupon-create-form';
import {fetchCategories, pickLocalized, type Category, type Product} from '@/lib/products';
import {
  buildSaleCampaignCreateInput,
  formatPercentValue,
  type SaleCampaign,
  type SaleCampaignCreateInput,
  type SaleCampaignFormDraft,
  type SaleCampaignUpdateInput
} from '@/lib/sales';

interface SaleCampaignsPanelProps {
  namespace: PromotionsNamespace;
  fetchCampaigns: () => Promise<SaleCampaign[]>;
  createCampaign: (input: SaleCampaignCreateInput) => Promise<SaleCampaign>;
  updateCampaign: (campaignId: number, input: SaleCampaignUpdateInput) => Promise<SaleCampaign>;
  fetchProducts: () => Promise<Product[]>;
}

const INPUT_STYLES =
  'min-h-11 w-full rounded-lg border border-stone-300 dark:border-stone-700 px-3 text-sm text-stone-900 dark:text-stone-100 focus:border-stone-900 dark:focus:border-stone-300 focus:outline-none';
const LABEL_STYLES = 'flex flex-col gap-1 text-xs font-medium text-stone-700 dark:text-stone-200';
const PRIMARY_BUTTON_STYLES =
  'min-h-11 rounded-lg bg-stone-900 dark:bg-stone-100 px-4 text-sm font-medium text-white dark:text-stone-900 hover:bg-stone-800 dark:hover:bg-stone-300 disabled:opacity-60';
const SECONDARY_BUTTON_STYLES =
  'min-h-11 rounded-lg border border-stone-300 dark:border-stone-700 px-3 text-sm font-medium text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800 disabled:opacity-60';
const ACTIVE_BADGE_STYLES =
  'shrink-0 rounded-full border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950 px-3 py-1 text-xs font-medium text-emerald-800 dark:text-emerald-200';
const IDLE_BADGE_STYLES =
  'shrink-0 rounded-full border border-stone-200 dark:border-stone-800 bg-stone-50 dark:bg-stone-950 px-3 py-1 text-xs font-medium text-stone-600 dark:text-stone-300';

const EMPTY_FORM: SaleCampaignFormDraft = {
  nameEn: '', nameDe: '', discountPercent: '', categoryId: '', productId: '', startsAt: '', endsAt: ''
};

function formatDate(value: string, locale: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString(locale);
}

export function SaleCampaignsPanel({namespace, fetchCampaigns, createCampaign, updateCampaign, fetchProducts}: SaleCampaignsPanelProps) {
  const t = useTranslations(namespace);
  const locale = useLocale();
  const [campaigns, setCampaigns] = useState<SaleCampaign[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [form, setForm] = useState<SaleCampaignFormDraft>(EMPTY_FORM);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<'idle' | 'created' | 'error'>('idle');
  const [toggleError, setToggleError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    // Categories and products are optional metadata here: a failed lookup must not hide the sales list.
    Promise.all([
      fetchCampaigns(),
      fetchCategories().catch(() => [] as Category[]),
      fetchProducts().catch(() => [] as Product[])
    ]).then(
      ([campaignList, categoryList, productList]) => {
        if (!cancelled) {
          setCampaigns(campaignList);
          setCategories(categoryList);
          setProducts(productList);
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
  }, [fetchCampaigns, fetchProducts]);

  const updateForm = (patch: Partial<SaleCampaignFormDraft>) => {
    setForm((state) => ({...state, ...patch}));
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const input = buildSaleCampaignCreateInput(form);
    if (input === null) {
      setStatus('error');
      return;
    }
    setBusy(true);
    setStatus('idle');
    try {
      const created = await createCampaign(input);
      setCampaigns((items) => [created, ...items]);
      setForm(EMPTY_FORM);
      setStatus('created');
    } catch {
      setStatus('error');
    } finally {
      setBusy(false);
    }
  };

  const handleToggle = async (campaign: SaleCampaign) => {
    setToggleError(false);
    try {
      const updated = await updateCampaign(campaign.id, {isActive: !campaign.is_active});
      setCampaigns((items) => items.map((item) => (item.id === updated.id ? updated : item)));
    } catch {
      setToggleError(true);
    }
  };

  const categoryLabel = (categoryId: number | null): string => {
    if (categoryId === null) {
      return t('saleCampaignAllCategories');
    }
    const category = categories.find((item) => item.id === categoryId);
    return category === undefined ? `#${categoryId}` : pickLocalized(category.name, locale) || category.slug;
  };

  const productLabel = (productId: number | null): string => {
    const product = productId === null ? undefined : products.find((item) => item.id === productId);
    const value = product === undefined
      ? (productId === null ? '' : `#${productId}`)
      : pickLocalized(product.title, locale) || product.slug;
    return value === '' ? t('saleCampaignAllProducts') : t('saleCampaignProductScope', {value});
  };

  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-sm font-semibold text-stone-900 dark:text-stone-100">{t('saleCampaignsTitle')}</h2>
      <form
        onSubmit={handleSubmit}
        className="rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 px-4 py-4"
        noValidate
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className={LABEL_STYLES}>
            {t('saleCampaignNameEnLabel')}
            <input
              name="name_en" maxLength={120} value={form.nameEn} className={INPUT_STYLES}
              onChange={(event) => updateForm({nameEn: event.target.value})}
            />
          </label>
          <label className={LABEL_STYLES}>
            {t('saleCampaignNameDeLabel')}
            <input
              name="name_de" maxLength={120} value={form.nameDe} className={INPUT_STYLES}
              onChange={(event) => updateForm({nameDe: event.target.value})}
            />
          </label>
          <label className={LABEL_STYLES}>
            {t('saleCampaignPercentLabel')}
            <input
              name="discount_percent" type="number" inputMode="decimal" min="0.01" max="100" step="0.01"
              value={form.discountPercent} className={INPUT_STYLES}
              onChange={(event) => updateForm({discountPercent: event.target.value})}
            />
          </label>
          <label className={LABEL_STYLES}>
            {t('saleCampaignCategoryLabel')}
            <select
              name="category_id" value={form.categoryId} className={INPUT_STYLES}
              onChange={(event) => updateForm({categoryId: event.target.value})}
            >
              <option value="">{t('saleCampaignAllCategories')}</option>
              {categories.map((category) => <option key={category.id} value={category.id}>{categoryLabel(category.id)}</option>)}
            </select>
          </label>
          <label className={LABEL_STYLES}>
            {t('saleCampaignProductLabel')}
            <select
              name="product_id" value={form.productId} className={INPUT_STYLES}
              onChange={(event) => updateForm({productId: event.target.value})}
            >
              <option value="">{t('saleCampaignAllProducts')}</option>
              {products.map((product) => (
                <option key={product.id} value={product.id}>
                  {pickLocalized(product.title, locale) || product.slug}
                </option>
              ))}
            </select>
          </label>
          <label className={LABEL_STYLES}>
            {t('saleCampaignStartsLabel')}
            <input name="starts_at" type="datetime-local" value={form.startsAt} className={INPUT_STYLES}
              onChange={(event) => updateForm({startsAt: event.target.value})} />
          </label>
          <label className={LABEL_STYLES}>
            {t('saleCampaignEndsLabel')}
            <input name="ends_at" type="datetime-local" value={form.endsAt} className={INPUT_STYLES}
              onChange={(event) => updateForm({endsAt: event.target.value})} />
          </label>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button type="submit" disabled={busy} className={PRIMARY_BUTTON_STYLES}>
            {busy ? t('saleCampaignSubmitting') : t('saleCampaignSubmit')}
          </button>
          {status === 'created' && (
            <p role="status" className="text-sm text-green-700 dark:text-green-300">
              {t('saleCampaignCreated')}
            </p>
          )}
        </div>

        {status === 'error' && (
          <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-300">
            {t('saleCampaignError')}
          </p>
        )}
      </form>


      {toggleError && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-300">
          {t('saleCampaignToggleError')}
        </p>
      )}
      {loadState === 'loading' && (
        <p role="status" className="text-sm text-stone-600 dark:text-stone-300">{t('loading')}</p>
      )}
      {loadState === 'error' && (
        <p role="alert" className="rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950 px-3 py-2 text-sm text-red-800 dark:text-red-200">
          {t('loadError')}
        </p>
      )}
      {loadState === 'ready' && campaigns.length === 0 && (
        <p className="rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 px-4 py-8 text-center text-sm text-stone-600 dark:text-stone-300">{t('saleCampaignsEmpty')}</p>
      )}
      {loadState === 'ready' && campaigns.length > 0 && (
        <ul className="flex flex-col gap-2">
          {campaigns.map((campaign) => {
            const percentOff = t('saleCampaignPercentOff', {value: formatPercentValue(campaign.discount_percent)});
            const name = pickLocalized(campaign.name, locale);
            return (
              <li
                key={campaign.id}
                className="rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 px-4 py-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-stone-900 dark:text-stone-100">
                      {name === '' ? percentOff : name}
                    </p>
                    {name !== '' && (
                      <p className="mt-1 text-sm text-stone-700 dark:text-stone-200">{percentOff}</p>
                    )}
                  </div>
                  <span className={campaign.is_active ? ACTIVE_BADGE_STYLES : IDLE_BADGE_STYLES}>
                    {campaign.is_active ? t('saleCampaignActive') : t('saleCampaignInactive')}
                  </span>
                </div>
                <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-stone-500 dark:text-stone-400">
                  <span>{categoryLabel(campaign.category_id)}</span>
                  <span>{productLabel(campaign.product_id)}</span>
                  <span>
                    {campaign.starts_at === null
                      ? t('saleCampaignNoStart')
                      : t('saleCampaignStartsAt', {date: formatDate(campaign.starts_at, locale)})}
                  </span>
                  <span>
                    {campaign.ends_at === null
                      ? t('saleCampaignNoEnd')
                      : t('saleCampaignEndsAt', {date: formatDate(campaign.ends_at, locale)})}
                  </span>
                </p>
                <button type="button" onClick={() => void handleToggle(campaign)} className={`mt-3 ${SECONDARY_BUTTON_STYLES}`}>
                  {campaign.is_active ? t('saleCampaignDeactivate') : t('saleCampaignActivate')}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

