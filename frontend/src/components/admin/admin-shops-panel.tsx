'use client';

import {useEffect, useState, type FormEvent} from 'react';
import {useTranslations} from 'next-intl';
import {
  fetchAdminShops,
  updateAdminShop,
  type AdminShop,
  type AdminShopUpdateInput
} from '@/lib/admin-ops';

const CARD_STYLES = 'rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 px-4 py-3';
const INPUT_STYLES =
  'min-h-11 w-full rounded-lg border border-stone-300 dark:border-stone-700 px-3 text-sm text-stone-900 dark:text-stone-100';
const PRIMARY_BUTTON_STYLES =
  'min-h-11 rounded-lg bg-stone-900 dark:bg-stone-100 px-4 text-sm font-medium text-white dark:text-stone-900 hover:bg-stone-800 dark:hover:bg-stone-300 disabled:opacity-60';
const SECONDARY_BUTTON_STYLES =
  'min-h-11 rounded-lg border border-stone-300 dark:border-stone-700 px-3 text-sm font-medium text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800 disabled:opacity-60';

interface AdminShopRowProps {
  shop: AdminShop;
  onUpdated: (shop: AdminShop) => void;
}

function AdminShopRow({shop, onUpdated}: AdminShopRowProps) {
  const t = useTranslations('Admin');
  const [rate, setRate] = useState(shop.custom_commission_rate ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  const apply = async (input: AdminShopUpdateInput) => {
    setBusy(true);
    setError(false);
    try {
      onUpdated(await updateAdminShop(shop.id, input));
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  };

  const handleRateSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = rate.trim();
    if (trimmed === '') {
      await apply({clearCustomCommission: true, customCommissionRate: null});
      return;
    }
    const value = Number(trimmed);
    if (!Number.isFinite(value) || value < 0 || value > 100) {
      setError(true);
      return;
    }
    await apply({customCommissionRate: trimmed});
  };

  const legal = [shop.legal_name, shop.vat_id]
    .filter((part) => part !== null && part !== '')
    .join(' · ');

  return (
    <article className={CARD_STYLES}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="truncate text-sm font-semibold text-stone-900 dark:text-stone-100">{shop.name}</h3>
          <p className="truncate text-xs text-stone-500 dark:text-stone-400">/{shop.slug}</p>
          {legal !== '' && <p className="mt-1 truncate text-xs text-stone-500 dark:text-stone-400">{legal}</p>}
        </div>
        <span
          className={`rounded-full px-2 py-0.5 text-xs font-medium ${
            shop.is_verified ? 'bg-green-100 dark:bg-green-900 text-green-800 dark:text-green-200' : 'bg-stone-100 dark:bg-stone-800 text-stone-600 dark:text-stone-300'
          }`}
        >
          {shop.is_verified ? t('shopVerified') : t('shopUnverified')}
        </span>
      </div>

      <div className="mt-3 flex flex-wrap items-end gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => void apply({isVerified: !shop.is_verified})}
          className={shop.is_verified ? SECONDARY_BUTTON_STYLES : PRIMARY_BUTTON_STYLES}
        >
          {shop.is_verified ? t('shopUnverify') : t('shopVerify')}
        </button>
        <form onSubmit={handleRateSubmit} className="flex flex-1 flex-wrap items-end gap-2">
          <div className="min-w-[8rem] flex-1">
            <label
              htmlFor={`shop-rate-${shop.id}`}
              className="block text-xs font-medium text-stone-700 dark:text-stone-200"
            >
              {t('shopCommissionLabel')}
            </label>
            <input
              id={`shop-rate-${shop.id}`}
              type="number"
              inputMode="decimal"
              min="0"
              max="100"
              step="0.01"
              value={rate}
              placeholder={t('shopCommissionPlaceholder')}
              onChange={(event) => setRate(event.target.value)}
              className={`mt-1 ${INPUT_STYLES}`}
            />
          </div>
          <button type="submit" disabled={busy} className={SECONDARY_BUTTON_STYLES}>
            {t('shopCommissionSave')}
          </button>
          {shop.custom_commission_rate !== null && (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setRate('');
                void apply({clearCustomCommission: true, customCommissionRate: null});
              }}
              className={SECONDARY_BUTTON_STYLES}
            >
              {t('shopCommissionReset')}
            </button>
          )}
        </form>
      </div>

      {error && (
        <p role="alert" className="mt-2 text-xs text-red-700 dark:text-red-300">
          {t('shopsError')}
        </p>
      )}
    </article>
  );
}

export function AdminShopsPanel() {
  const t = useTranslations('Admin');
  const [shops, setShops] = useState<AdminShop[]>([]);
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'error'>('loading');

  useEffect(() => {
    let cancelled = false;
    fetchAdminShops().then(
      (result) => {
        if (!cancelled) {
          setShops(result);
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

  const handleUpdated = (updated: AdminShop) => {
    setShops((items) => items.map((shop) => (shop.id === updated.id ? updated : shop)));
  };

  if (loadState === 'loading') {
    return (
      <p role="status" className="text-sm text-stone-600 dark:text-stone-300">
        {t('loading')}
      </p>
    );
  }
  if (loadState === 'error') {
    return (
      <p role="alert" className="rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950 px-3 py-2 text-sm text-red-800 dark:text-red-200">
        {t('loadError')}
      </p>
    );
  }
  if (shops.length === 0) {
    return (
      <p className="rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 px-4 py-8 text-center text-sm text-stone-600 dark:text-stone-300">
        {t('shopsEmpty')}
      </p>
    );
  }

  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-sm font-semibold text-stone-900 dark:text-stone-100">{t('shopsTitle')}</h2>
      <div className="flex flex-col gap-2">
        {shops.map((shop) => (
          <AdminShopRow key={shop.id} shop={shop} onUpdated={handleUpdated} />
        ))}
      </div>
    </section>
  );
}
