'use client';

import {useEffect, useState, type FormEvent} from 'react';
import {useLocale, useTranslations} from 'next-intl';
import {CouponCreateForm} from '@/components/promotions/coupon-create-form';
import {CouponList} from '@/components/promotions/coupon-list';
import {SaleCampaignsPanel} from '@/components/promotions/sale-campaigns-panel';
import {fetchProducts, formatPrice, type Product} from '@/lib/products';
import {
  createAdminCoupon,
  createAdminGiftCard,
  fetchAdminCoupons,
  fetchAdminGiftCards,
  type Coupon,
  type GiftCard
} from '@/lib/promotions';
import {createAdminSale, fetchAdminSales, updateAdminSale} from '@/lib/sales';

const INPUT_STYLES =
  'min-h-11 w-full rounded-lg border border-stone-300 dark:border-stone-700 px-3 text-sm text-stone-900 dark:text-stone-100 focus:border-stone-900 dark:focus:border-stone-300 focus:outline-none';
const PRIMARY_BUTTON_STYLES =
  'min-h-11 rounded-lg bg-stone-900 dark:bg-stone-100 px-4 text-sm font-medium text-white dark:text-stone-900 hover:bg-stone-800 dark:hover:bg-stone-300 disabled:opacity-60';

function formatDate(value: string, locale: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString(locale);
}

// Platform sales may target any published storefront product.
async function fetchPublishedProducts(): Promise<Product[]> {
  const list = await fetchProducts({limit: 100});
  return list.items;
}

interface GiftCardFormProps {
  onCreated: (card: GiftCard) => void;
}

function GiftCardForm({onCreated}: GiftCardFormProps) {
  const t = useTranslations('Admin');
  const [code, setCode] = useState('');
  const [balance, setBalance] = useState('');
  const [recipient, setRecipient] = useState('');
  const [expiresAt, setExpiresAt] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<'idle' | 'created' | 'error'>('idle');

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmedCode = code.trim();
    const amount = Number(balance);
    const expiry = expiresAt.trim() === '' ? null : new Date(expiresAt);
    if (
      trimmedCode.length < 3 || !Number.isFinite(amount) || amount <= 0 ||
      (expiry !== null && Number.isNaN(expiry.getTime()))
    ) {
      setStatus('error');
      return;
    }
    setBusy(true);
    setStatus('idle');
    try {
      const card = await createAdminGiftCard({
        code: trimmedCode,
        initialBalance: amount.toFixed(2),
        recipientEmail: recipient.trim() === '' ? null : recipient.trim(),
        expiresAt: expiry === null ? null : expiry.toISOString()
      });
      onCreated(card);
      setCode('');
      setBalance('');
      setRecipient('');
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
          <span className="text-xs font-medium text-stone-700 dark:text-stone-200">{t('giftCardCodeLabel')}</span>
          <input
            name="gift_card_code"
            required
            minLength={3}
            maxLength={32}
            value={code}
            placeholder={t('giftCardCodePlaceholder')}
            onChange={(event) => setCode(event.target.value.toUpperCase())}
            className={INPUT_STYLES}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-stone-700 dark:text-stone-200">{t('giftCardBalanceLabel')}</span>
          <input
            name="initial_balance"
            required
            type="number"
            inputMode="decimal"
            min="0.01"
            step="0.01"
            value={balance}
            onChange={(event) => setBalance(event.target.value)}
            className={INPUT_STYLES}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-stone-700 dark:text-stone-200">{t('giftCardRecipientLabel')}</span>
          <input
            name="recipient_email"
            type="email"
            maxLength={320}
            value={recipient}
            onChange={(event) => setRecipient(event.target.value)}
            className={INPUT_STYLES}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-stone-700 dark:text-stone-200">{t('giftCardExpiresLabel')}</span>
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
          {busy ? t('giftCardSubmitting') : t('giftCardSubmit')}
        </button>
        {status === 'created' && (
          <p role="status" className="text-sm text-green-700 dark:text-green-300">
            {t('giftCardCreated')}
          </p>
        )}
      </div>

      {status === 'error' && (
        <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-300">
          {t('giftCardError')}
        </p>
      )}
    </form>
  );
}

function GiftCardList({cards}: {cards: readonly GiftCard[]}) {
  const t = useTranslations('Admin');
  const locale = useLocale();

  if (cards.length === 0) {
    return (
      <p className="rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 px-4 py-8 text-center text-sm text-stone-600 dark:text-stone-300">
        {t('giftCardsEmpty')}
      </p>
    );
  }

  return (
    <ul className="flex flex-col gap-2">
      {cards.map((card) => (
        <li key={card.id} className="rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 px-4 py-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <p className="truncate font-mono text-sm font-semibold text-stone-900 dark:text-stone-100">{card.code}</p>
            <span className="shrink-0 text-sm font-medium text-stone-900 dark:text-stone-100">
              {t('giftCardBalance', {amount: formatPrice(card.current_balance, locale)})}
            </span>
          </div>
          <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-stone-500 dark:text-stone-400">
            <span>
              {t('giftCardInitialBalance', {amount: formatPrice(card.initial_balance, locale)})}
            </span>
            <span>
              {card.expires_at === null
                ? t('giftCardNoExpiry')
                : t('giftCardExpiresAt', {date: formatDate(card.expires_at, locale)})}
            </span>
            {card.recipient_email !== null && <span>{card.recipient_email}</span>}
          </p>
        </li>
      ))}
    </ul>
  );
}

export function AdminPromotionsPanel() {
  const t = useTranslations('Admin');
  const [coupons, setCoupons] = useState<Coupon[]>([]);
  const [cards, setCards] = useState<GiftCard[]>([]);
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'error'>('loading');

  useEffect(() => {
    let cancelled = false;
    Promise.all([fetchAdminCoupons(), fetchAdminGiftCards()]).then(
      ([couponList, cardList]) => {
        if (!cancelled) {
          setCoupons(couponList);
          setCards(cardList);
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

  const handleCouponCreated = (coupon: Coupon) => {
    setCoupons((items) => [coupon, ...items]);
  };

  const handleCardCreated = (card: GiftCard) => {
    setCards((items) => [card, ...items]);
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
      <p
        role="alert"
        className="rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950 px-3 py-2 text-sm text-red-800 dark:text-red-200"
      >
        {t('loadError')}
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <p className="text-sm text-stone-600 dark:text-stone-300">{t('promotionsSubtitle')}</p>

      <section className="flex flex-col gap-3">
        <h2 className="text-sm font-semibold text-stone-900 dark:text-stone-100">{t('couponsTitle')}</h2>
        <CouponCreateForm
          namespace="Admin"
          createCoupon={createAdminCoupon}
          onCreated={handleCouponCreated}
        />
        <CouponList namespace="Admin" coupons={coupons} />
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-sm font-semibold text-stone-900 dark:text-stone-100">{t('giftCardsTitle')}</h2>
        <GiftCardForm onCreated={handleCardCreated} />
        <GiftCardList cards={cards} />
      </section>

      <SaleCampaignsPanel
        namespace="Admin"
        fetchCampaigns={fetchAdminSales}
        createCampaign={createAdminSale}
        updateCampaign={updateAdminSale}
        fetchProducts={fetchPublishedProducts}
      />
    </div>
  );
}

