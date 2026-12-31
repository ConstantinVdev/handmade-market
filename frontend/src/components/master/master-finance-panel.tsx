'use client';

import {useCallback, useEffect, useState, type FormEvent} from 'react';
import {useLocale, useTranslations} from 'next-intl';
import {formatDisplayPrice} from '@/lib/currency';
import {
  fetchMasterFinance,
  requestMasterPayout,
  type MasterFinanceSummary
} from '@/lib/master-ops';
import {useCurrency} from '@/lib/use-currency';

type PayoutStatusKey = 'payoutStatusRequested' | 'payoutStatusPaid' | 'payoutStatusRejected';

const PAYOUT_STATUS_KEYS: Record<string, PayoutStatusKey> = {
  requested: 'payoutStatusRequested',
  paid: 'payoutStatusPaid',
  rejected: 'payoutStatusRejected'
};

type PayoutMethod = 'paypal' | 'bank';

const PAYOUT_METHODS: readonly PayoutMethod[] = ['paypal', 'bank'];

const METHOD_LABELS: Record<PayoutMethod, 'payoutMethodPaypal' | 'payoutMethodBank'> = {
  paypal: 'payoutMethodPaypal',
  bank: 'payoutMethodBank'
};

const CARD_STYLES = 'rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 px-4 py-3';
const INPUT_STYLES =
  'min-h-11 w-full rounded-lg border border-stone-300 dark:border-stone-700 px-3 text-sm text-stone-900 dark:text-stone-100';

function formatDate(value: string, locale: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return new Intl.DateTimeFormat(locale, {dateStyle: 'medium'}).format(date);
}

export function MasterFinancePanel() {
  const t = useTranslations('MasterOps');
  const locale = useLocale();
  const {currency, rates} = useCurrency();
  const [summary, setSummary] = useState<MasterFinanceSummary | null>(null);
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<PayoutMethod>('paypal');
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<'success' | 'error' | null>(null);

  const load = useCallback(() => {
    fetchMasterFinance().then(
      (result) => {
        setSummary(result);
        setLoadState('ready');
      },
      () => {
        setLoadState('error');
      }
    );
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmedAmount = amount.trim();
    if (trimmedAmount === '' || !Number.isFinite(Number(trimmedAmount)) || Number(trimmedAmount) <= 0) {
      setNotice('error');
      return;
    }
    setSubmitting(true);
    setNotice(null);
    try {
      const trimmedNote = note.trim();
      await requestMasterPayout({
        amount: trimmedAmount,
        payoutMethod: method,
        note: trimmedNote === '' ? null : trimmedNote
      });
      setAmount('');
      setNote('');
      setNotice('success');
      load();
    } catch {
      setNotice('error');
    } finally {
      setSubmitting(false);
    }
  };

  if (loadState === 'loading' || summary === null) {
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

  const cards = [
    {key: 'balanceAvailable' as const, value: summary.available_balance},
    {key: 'totalEarned' as const, value: summary.total_earned},
    {key: 'totalPaidOut' as const, value: summary.total_paid_out},
    {key: 'pendingPayouts' as const, value: summary.pending_payouts}
  ];

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {cards.map((card) => (
          <div key={card.key} className={CARD_STYLES}>
            <p className="text-xs text-stone-500 dark:text-stone-400">{t(card.key)}</p>
            <p className="mt-1 text-base font-semibold text-stone-900 dark:text-stone-100 sm:text-lg">
              {formatDisplayPrice(card.value, currency, rates, locale)}
            </p>
          </div>
        ))}
      </div>

      <form
        onSubmit={handleSubmit}
        className="flex flex-col gap-3 rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 px-4 py-4"
      >
        <div>
          <label htmlFor="payout-amount" className="block text-xs font-medium text-stone-700 dark:text-stone-200">
            {t('payoutAmountLabel')}
          </label>
          <input
            id="payout-amount"
            type="number"
            inputMode="decimal"
            min="0.01"
            step="0.01"
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
            className={`mt-1 ${INPUT_STYLES}`}
          />
        </div>
        <div>
          <label htmlFor="payout-method" className="block text-xs font-medium text-stone-700 dark:text-stone-200">
            {t('payoutMethodLabel')}
          </label>
          <select
            id="payout-method"
            value={method}
            onChange={(event) => setMethod(event.target.value === 'bank' ? 'bank' : 'paypal')}
            className={`mt-1 ${INPUT_STYLES}`}
          >
            {PAYOUT_METHODS.map((option) => (
              <option key={option} value={option}>
                {t(METHOD_LABELS[option])}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="payout-note" className="block text-xs font-medium text-stone-700 dark:text-stone-200">
            {t('payoutNoteLabel')}
          </label>
          <textarea
            id="payout-note"
            rows={2}
            maxLength={500}
            value={note}
            placeholder={t('payoutNotePlaceholder')}
            onChange={(event) => setNote(event.target.value)}
            className="mt-1 w-full rounded-lg border border-stone-300 dark:border-stone-700 px-3 py-2 text-sm text-stone-900 dark:text-stone-100"
          />
        </div>
        {notice === 'success' && (
          <p role="status" className="text-xs text-green-700 dark:text-green-300">
            {t('payoutSuccess')}
          </p>
        )}
        {notice === 'error' && (
          <p role="alert" className="text-xs text-red-700 dark:text-red-300">
            {t('payoutError')}
          </p>
        )}
        <div>
          <button
            type="submit"
            disabled={submitting}
            className="min-h-11 rounded-lg bg-stone-900 dark:bg-stone-100 px-4 text-sm font-medium text-white dark:text-stone-900 hover:bg-stone-800 dark:hover:bg-stone-300 disabled:opacity-60"
          >
            {submitting ? t('payoutSubmitting') : t('payoutSubmit')}
          </button>
        </div>
      </form>

      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-semibold text-stone-900 dark:text-stone-100">{t('payoutsTitle')}</h2>
        {summary.payouts.length === 0 ? (
          <p className="rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 px-4 py-6 text-center text-sm text-stone-600 dark:text-stone-300">
            {t('payoutsEmpty')}
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {summary.payouts.map((payout) => (
              <li key={payout.id} className={CARD_STYLES}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-stone-900 dark:text-stone-100">
                      {formatDisplayPrice(payout.amount, currency, rates, locale)}
                    </p>
                    <p className="text-xs text-stone-500 dark:text-stone-400">
                      {payout.payout_method === 'paypal'
                        ? t('payoutMethodPaypal')
                        : payout.payout_method === 'bank'
                          ? t('payoutMethodBank')
                          : payout.payout_method}
                    </p>
                  </div>
                  <span className="rounded-full border border-stone-300 dark:border-stone-700 px-2 py-0.5 text-xs font-medium text-stone-700 dark:text-stone-200">
                    {t(PAYOUT_STATUS_KEYS[payout.status] ?? 'payoutStatusRequested')}
                  </span>
                </div>
                <p className="mt-2 text-xs text-stone-600 dark:text-stone-300">
                  {t('payoutCreatedAt', {date: formatDate(payout.created_at, locale)})}
                </p>
                {payout.paid_at !== null && (
                  <p className="text-xs text-stone-600 dark:text-stone-300">
                    {t('payoutPaidAt', {date: formatDate(payout.paid_at, locale)})}
                  </p>
                )}
                {payout.note !== null && payout.note !== '' && (
                  <p className="mt-1 text-xs text-stone-600 dark:text-stone-300">{payout.note}</p>
                )}
                {payout.reference !== null && payout.reference !== '' && (
                  <p className="mt-1 text-xs text-stone-600 dark:text-stone-300">
                    <span className="font-mono">{payout.reference}</span>
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
