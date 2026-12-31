'use client';

import {useEffect, useMemo, useState, type FormEvent} from 'react';
import {useLocale, useTranslations} from 'next-intl';
import type {CartLine} from '@/lib/cart';
import {formatDisplayPrice} from '@/lib/currency';
import {
  PromotionApiError,
  normalizePromotionCode,
  previewPromotions,
  type PromotionPreview
} from '@/lib/promotions';
import {useCurrency} from '@/lib/use-currency';

export interface AppliedPromoCodes {
  couponCode: string;
  giftCardCode: string;
}

const EMPTY_CODES: AppliedPromoCodes = {couponCode: '', giftCardCode: ''};

const INPUT_STYLES =
  'min-h-11 w-full rounded-lg border border-stone-300 dark:border-stone-700 px-3 text-sm text-stone-900 dark:text-stone-100 focus:border-stone-900 dark:focus:border-stone-300 focus:outline-none';
const PRIMARY_BUTTON_STYLES =
  'min-h-11 rounded-lg bg-stone-900 dark:bg-stone-100 px-4 text-sm font-medium text-white dark:text-stone-900 hover:bg-stone-800 dark:hover:bg-stone-300 disabled:opacity-60';
const SECONDARY_BUTTON_STYLES =
  'min-h-11 rounded-lg border border-stone-300 dark:border-stone-700 px-3 text-sm font-medium text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800';

interface PromotionCodesPanelProps {
  lines: readonly CartLine[];
  onAppliedChange: (codes: AppliedPromoCodes) => void;
}

export function PromotionCodesPanel({lines, onAppliedChange}: PromotionCodesPanelProps) {
  const t = useTranslations('Cart');
  const locale = useLocale();
  const {currency, rates} = useCurrency();
  const [couponInput, setCouponInput] = useState('');
  const [giftCardInput, setGiftCardInput] = useState('');
  const [applied, setApplied] = useState<AppliedPromoCodes>(EMPTY_CODES);
  const [preview, setPreview] = useState<PromotionPreview | null>(null);
  const [state, setState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [errorKey, setErrorKey] = useState<'codeInvalid' | 'codesError' | null>(null);
  // The composition key re-runs the preview whenever cart quantities change.
  const itemsKey = useMemo(
    () => lines.map((line) => `${line.variantId}:${line.quantity}`).join(','),
    [lines]
  );

  useEffect(() => {
    if ((applied.couponCode === '' && applied.giftCardCode === '') || lines.length === 0) {
      setPreview(null);
      setState('idle');
      setErrorKey(null);
      return;
    }
    let cancelled = false;
    setState('loading');
    setErrorKey(null);
    previewPromotions({
      items: lines.map((line) => ({variant_id: line.variantId, quantity: line.quantity})),
      couponCode: applied.couponCode,
      giftCardCode: applied.giftCardCode
    }).then(
      (result) => {
        if (!cancelled) {
          setPreview(result);
          setState('ready');
        }
      },
      (error: unknown) => {
        if (!cancelled) {
          setPreview(null);
          setState('error');
          setErrorKey(
            error instanceof PromotionApiError && error.status === 400
              ? 'codeInvalid'
              : 'codesError'
          );
        }
      }
    );
    return () => {
      cancelled = true;
    };
  }, [applied, itemsKey]);

  // Only codes confirmed by the preview are forwarded to the checkout.
  const validCoupon = state === 'ready' ? applied.couponCode : '';
  const validGiftCard = state === 'ready' ? applied.giftCardCode : '';

  useEffect(() => {
    onAppliedChange({couponCode: validCoupon, giftCardCode: validGiftCard});
  }, [onAppliedChange, validCoupon, validGiftCard]);

  const handleApply = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setApplied({
      couponCode: normalizePromotionCode(couponInput),
      giftCardCode: normalizePromotionCode(giftCardInput)
    });
  };

  const handleClear = () => {
    setCouponInput('');
    setGiftCardInput('');
    setApplied(EMPTY_CODES);
    setPreview(null);
    setState('idle');
    setErrorKey(null);
  };

  const canApply = couponInput.trim() !== '' || giftCardInput.trim() !== '';

  return (
    <section className="rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 px-4 py-4">
      <h2 className="text-base font-semibold text-stone-900 dark:text-stone-100">{t('promoCodesTitle')}</h2>

      <form onSubmit={handleApply} className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-end">
        <label className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="text-xs font-medium text-stone-700 dark:text-stone-200">{t('couponCodeLabel')}</span>
          <input
            name="coupon_code"
            maxLength={32}
            autoCapitalize="characters"
            spellCheck={false}
            value={couponInput}
            placeholder={t('couponCodePlaceholder')}
            onChange={(event) => setCouponInput(event.target.value)}
            className={INPUT_STYLES}
          />
        </label>
        <label className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="text-xs font-medium text-stone-700 dark:text-stone-200">{t('giftCardCodeLabel')}</span>
          <input
            name="gift_card_code"
            maxLength={32}
            autoCapitalize="characters"
            spellCheck={false}
            value={giftCardInput}
            placeholder={t('giftCardCodePlaceholder')}
            onChange={(event) => setGiftCardInput(event.target.value)}
            className={INPUT_STYLES}
          />
        </label>
        <button type="submit" disabled={!canApply} className={PRIMARY_BUTTON_STYLES}>
          {state === 'loading' ? t('applyingCodes') : t('applyCodes')}
        </button>
      </form>

      <p className="mt-2 text-xs text-stone-500 dark:text-stone-400">{t('appliedCodesHint')}</p>

      {errorKey !== null && (
        <p
          role="alert"
          className="mt-3 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950 px-3 py-2 text-sm text-red-800 dark:text-red-200"
        >
          {t(errorKey)}
        </p>
      )}

      {state === 'ready' && preview !== null && (
        <dl className="mt-3 flex flex-col gap-1 text-sm">
          <div className="flex items-center justify-between gap-2">
            <dt className="text-stone-600 dark:text-stone-300">{t('orderTotal')}</dt>
            <dd className="text-stone-900 dark:text-stone-100">
              {formatDisplayPrice(preview.raw_total, currency, rates, locale)}
            </dd>
          </div>
          {Number(preview.discount_amount) > 0 && (
            <div className="flex items-center justify-between gap-2">
              <dt className="text-stone-600 dark:text-stone-300">{t('discountRow')}</dt>
              <dd className="font-medium text-green-700 dark:text-green-300">
                −{formatDisplayPrice(preview.discount_amount, currency, rates, locale)}
              </dd>
            </div>
          )}
          {Number(preview.gift_card_amount) > 0 && (
            <div className="flex items-center justify-between gap-2">
              <dt className="text-stone-600 dark:text-stone-300">{t('giftCardRow')}</dt>
              <dd className="font-medium text-green-700 dark:text-green-300">
                −{formatDisplayPrice(preview.gift_card_amount, currency, rates, locale)}
              </dd>
            </div>
          )}
          <div className="flex items-center justify-between gap-2 border-t border-stone-200 dark:border-stone-800 pt-2">
            <dt className="font-semibold text-stone-900 dark:text-stone-100">{t('finalTotal')}</dt>
            <dd className="text-base font-semibold text-stone-900 dark:text-stone-100">
              {formatDisplayPrice(preview.final_total, currency, rates, locale)}
            </dd>
          </div>
        </dl>
      )}

      {(applied.couponCode !== '' || applied.giftCardCode !== '') && (
        <button
          type="button"
          onClick={handleClear}
          className={`mt-3 ${SECONDARY_BUTTON_STYLES}`}
        >
          {t('clearCodes')}
        </button>
      )}
    </section>
  );
}

