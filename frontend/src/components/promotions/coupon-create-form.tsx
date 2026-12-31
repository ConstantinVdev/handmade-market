'use client';

import {useState, type FormEvent} from 'react';
import {useTranslations} from 'next-intl';
import {
  buildCouponCreateInput,
  type Coupon,
  type CouponCreateInput,
  type DiscountType
} from '@/lib/promotions';

export type PromotionsNamespace = 'MasterOps' | 'Admin';

const INPUT_STYLES =
  'min-h-11 w-full rounded-lg border border-stone-300 dark:border-stone-700 px-3 text-sm text-stone-900 dark:text-stone-100 focus:border-stone-900 dark:focus:border-stone-300 focus:outline-none';
const PRIMARY_BUTTON_STYLES =
  'min-h-11 rounded-lg bg-stone-900 dark:bg-stone-100 px-4 text-sm font-medium text-white dark:text-stone-900 hover:bg-stone-800 dark:hover:bg-stone-300 disabled:opacity-60';

interface CouponCreateFormProps {
  namespace: PromotionsNamespace;
  createCoupon: (input: CouponCreateInput) => Promise<Coupon>;
  onCreated: (coupon: Coupon) => void;
}

export function CouponCreateForm({namespace, createCoupon, onCreated}: CouponCreateFormProps) {
  const t = useTranslations(namespace);
  const [code, setCode] = useState('');
  const [discountType, setDiscountType] = useState<DiscountType>('percent');
  const [value, setValue] = useState('');
  const [minOrder, setMinOrder] = useState('');
  const [maxUses, setMaxUses] = useState('');
  const [expiresAt, setExpiresAt] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<'idle' | 'created' | 'error'>('idle');

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const input = buildCouponCreateInput({
      code,
      discountType,
      discountValue: value,
      minOrderAmount: minOrder,
      maxUses,
      expiresAt
    });
    if (input === null) {
      setStatus('error');
      return;
    }
    setBusy(true);
    setStatus('idle');
    try {
      const coupon = await createCoupon(input);
      onCreated(coupon);
      setCode('');
      setValue('');
      setMinOrder('');
      setMaxUses('');
      setExpiresAt('');
      setStatus('created');
    } catch {
      setStatus('error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 px-4 py-4"
      noValidate
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-stone-700 dark:text-stone-200">{t('couponCodeLabel')}</span>
          <input
            name="coupon_code"
            required
            minLength={3}
            maxLength={32}
            value={code}
            placeholder={t('couponCodePlaceholder')}
            onChange={(event) => setCode(event.target.value.toUpperCase())}
            className={INPUT_STYLES}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-stone-700 dark:text-stone-200">{t('couponTypeLabel')}</span>
          <select
            name="discount_type"
            value={discountType}
            onChange={(event) =>
              setDiscountType(event.target.value === 'fixed' ? 'fixed' : 'percent')
            }
            className={INPUT_STYLES}
          >
            <option value="percent">{t('couponTypePercent')}</option>
            <option value="fixed">{t('couponTypeFixed')}</option>
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-stone-700 dark:text-stone-200">{t('couponValueLabel')}</span>
          <input
            name="discount_value"
            required
            type="number"
            inputMode="decimal"
            min="0.01"
            max={discountType === 'percent' ? '100' : undefined}
            step="0.01"
            value={value}
            onChange={(event) => setValue(event.target.value)}
            className={INPUT_STYLES}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-stone-700 dark:text-stone-200">{t('couponMinOrderLabel')}</span>
          <input
            name="min_order_amount"
            type="number"
            inputMode="decimal"
            min="0"
            step="0.01"
            value={minOrder}
            onChange={(event) => setMinOrder(event.target.value)}
            className={INPUT_STYLES}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-stone-700 dark:text-stone-200">{t('couponMaxUsesLabel')}</span>
          <input
            name="max_uses"
            type="number"
            inputMode="numeric"
            min="1"
            step="1"
            value={maxUses}
            onChange={(event) => setMaxUses(event.target.value)}
            className={INPUT_STYLES}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-stone-700 dark:text-stone-200">{t('couponExpiresLabel')}</span>
          <input
            name="expires_at"
            type="datetime-local"
            value={expiresAt}
            onChange={(event) => setExpiresAt(event.target.value)}
            className={INPUT_STYLES}
          />
        </label>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button type="submit" disabled={busy} className={PRIMARY_BUTTON_STYLES}>
          {busy ? t('couponSubmitting') : t('couponSubmit')}
        </button>
        {status === 'created' && (
          <p role="status" className="text-sm text-green-700 dark:text-green-300">
            {t('couponCreated')}
          </p>
        )}
      </div>

      {status === 'error' && (
        <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-300">
          {t('couponError')}
        </p>
      )}
    </form>
  );
}
