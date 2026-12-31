'use client';

import {useRef, useState, type FormEvent} from 'react';
import {useLocale, useTranslations} from 'next-intl';
import {Link} from '@/i18n/navigation';
import {useAuthSession} from '@/lib/use-auth-session';
import {
  OrderApiError,
  createIdempotencyKey,
  submitCheckout,
  type CartLine,
  type PaymentProvider,
  type ShippingAddressInput
} from '@/lib/cart';

type CheckoutErrorKey =
  | 'gatewayUnavailable'
  | 'stockError'
  | 'selfPurchase'
  | 'invalidInput'
  | 'codeInvalid'
  | 'genericError'
  | 'networkError';

const PAYMENT_PROVIDERS: readonly PaymentProvider[] = ['stripe', 'paypal'];

const INPUT_STYLES =
  'min-h-11 rounded-lg border border-stone-300 dark:border-stone-700 px-3 py-2 text-sm text-stone-900 dark:text-stone-100 focus:border-stone-900 dark:focus:border-stone-300 focus:outline-none';

function checkoutErrorKey(error: unknown, hasPromoCodes: boolean): CheckoutErrorKey {
  if (!(error instanceof OrderApiError)) {
    return 'networkError';
  }
  if (error.status === 503) {
    return 'gatewayUnavailable';
  }
  if (error.status === 409) {
    return 'stockError';
  }
  if (error.status === 403) {
    return 'selfPurchase';
  }
  if (error.status === 400) {
    return hasPromoCodes ? 'codeInvalid' : 'invalidInput';
  }
  return 'genericError';
}

interface CheckoutFormProps {
  lines: readonly CartLine[];
  couponCode?: string;
  giftCardCode?: string;
  onCheckoutStarted: () => void;
}

export function CheckoutForm({
  lines,
  couponCode = '',
  giftCardCode = '',
  onCheckoutStarted
}: CheckoutFormProps) {
  const t = useTranslations('Cart');
  const locale = useLocale();
  const {status} = useAuthSession();
  const [provider, setProvider] = useState<PaymentProvider>('stripe');
  const [submitting, setSubmitting] = useState(false);
  const [errorKey, setErrorKey] = useState<CheckoutErrorKey | null>(null);
  const idempotencyRef = useRef('');

  const isGuest = status !== 'authenticated';
  const isDisabled = isGuest || submitting;

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isDisabled) {
      return;
    }
    setSubmitting(true);
    setErrorKey(null);
    const data = new FormData(event.currentTarget);
    const text = (name: string): string => String(data.get(name) ?? '').trim();
    const phone = text('phone');
    const shippingAddress: ShippingAddressInput = {
      full_name: text('full_name'),
      street: text('street'),
      city: text('city'),
      postal_code: text('postal_code'),
      country_code: text('country_code').toUpperCase(),
      phone: phone === '' ? null : phone
    };
    // A retry after a failed gateway call reuses the key so the same reservation is reused.
    idempotencyRef.current ||= createIdempotencyKey();
    try {
      const result = await submitCheckout({
        items: lines.map((line) => ({variant_id: line.variantId, quantity: line.quantity})),
        shippingAddress,
        paymentProvider: provider,
        idempotencyKey: idempotencyRef.current,
        locale,
        couponCode: couponCode,
        giftCardCode: giftCardCode
      });
      onCheckoutStarted();
      // A fully discounted order skips the gateway and returns the orders page URL.
      window.location.assign(result.checkout_url);
    } catch (error) {
      setErrorKey(checkoutErrorKey(error, couponCode !== '' || giftCardCode !== ''));
      setSubmitting(false);
    }
  };

  return (
    <section className="rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 px-4 py-4">
      <h2 className="text-base font-semibold text-stone-900 dark:text-stone-100">{t('checkoutTitle')}</h2>

      {isGuest && (
        <div className="mt-3 rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950 px-3 py-2 text-sm text-amber-900 dark:text-amber-200">
          <p>{t('guestNotice')}</p>
          <Link href="/login" className="mt-1 inline-flex min-h-11 items-center font-medium underline hover:no-underline">
            {t('toLogin')}
          </Link>
        </div>
      )}

      <form onSubmit={handleSubmit} className="mt-4 flex flex-col gap-4">
        <fieldset disabled={isDisabled} className="flex min-w-0 flex-col gap-3">
          <legend className="text-sm font-semibold text-stone-900 dark:text-stone-100">{t('shippingSection')}</legend>
          <label className="flex flex-col gap-1">
            <span className="text-sm font-medium text-stone-700 dark:text-stone-200">{t('fullNameLabel')}</span>
            <input name="full_name" required maxLength={200} autoComplete="name" className={INPUT_STYLES} />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-sm font-medium text-stone-700 dark:text-stone-200">{t('streetLabel')}</span>
            <input name="street" required maxLength={200} autoComplete="address-line1" className={INPUT_STYLES} />
          </label>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1">
              <span className="text-sm font-medium text-stone-700 dark:text-stone-200">{t('postalCodeLabel')}</span>
              <input name="postal_code" required maxLength={20} autoComplete="postal-code" className={INPUT_STYLES} />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-sm font-medium text-stone-700 dark:text-stone-200">{t('cityLabel')}</span>
              <input name="city" required maxLength={100} autoComplete="address-level2" className={INPUT_STYLES} />
            </label>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1">
              <span className="text-sm font-medium text-stone-700 dark:text-stone-200">{t('countryLabel')}</span>
              <input
                name="country_code"
                required
                maxLength={2}
                minLength={2}
                pattern="[A-Za-z]{2}"
                autoComplete="country"
                placeholder="DE"
                className={INPUT_STYLES}
              />
              <span className="text-xs text-stone-500 dark:text-stone-400">{t('countryHint')}</span>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-sm font-medium text-stone-700 dark:text-stone-200">{t('phoneLabel')}</span>
              <input name="phone" maxLength={40} autoComplete="tel" inputMode="tel" className={INPUT_STYLES} />
            </label>
          </div>
        </fieldset>

        <fieldset disabled={isDisabled} className="flex min-w-0 flex-col gap-2">
          <legend className="text-sm font-semibold text-stone-900 dark:text-stone-100">{t('paymentSection')}</legend>
          <div role="radiogroup" aria-label={t('paymentSection')} className="flex flex-col gap-2 sm:flex-row">
            {PAYMENT_PROVIDERS.map((option) => {
              const isActive = provider === option;
              return (
                <button
                  key={option}
                  type="button"
                  role="radio"
                  aria-checked={isActive}
                  onClick={() => setProvider(option)}
                  className={`min-h-11 flex-1 rounded-lg border px-3 text-sm font-medium ${
                    isActive
                      ? 'border-stone-900 dark:border-stone-100 bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900'
                      : 'border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-900 text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800'
                  }`}
                >
                  {option === 'stripe' ? t('providerStripe') : t('providerPayPal')}
                </button>
              );
            })}
          </div>
          <p className="text-xs text-stone-500 dark:text-stone-400">{t('providerHint')}</p>
        </fieldset>

        <p className="text-xs text-stone-600 dark:text-stone-300">{t('eurNotice')}</p>
        <p className="text-xs text-stone-600 dark:text-stone-300">{t('withdrawalNotice')}</p>

        {errorKey !== null && (
          <p role="alert" className="rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950 px-3 py-2 text-sm text-red-800 dark:text-red-200">
            {t(errorKey)}
          </p>
        )}

        <button
          type="submit"
          disabled={isDisabled}
          className="min-h-12 rounded-lg bg-stone-900 dark:bg-stone-100 px-4 text-sm font-semibold text-white dark:text-stone-900 hover:bg-stone-800 dark:hover:bg-stone-300 disabled:cursor-not-allowed disabled:bg-stone-300 dark:disabled:bg-stone-700"
        >
          {submitting ? t('submitting') : t('submit')}
        </button>
      </form>
    </section>
  );
}
