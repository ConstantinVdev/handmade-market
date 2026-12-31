'use client';

import {useEffect, useState} from 'react';
import {useLocale, useTranslations} from 'next-intl';
import {
  fetchAdminPayouts,
  resolveAdminPayout,
  type AdminPayout,
  type PayoutResolveAction
} from '@/lib/admin-ops';
import {formatMoneyAmount} from '@/lib/currency';

type PayoutStatusKey = 'payoutStatusRequested' | 'payoutStatusPaid' | 'payoutStatusRejected';

const PAYOUT_STATUS_KEYS: Record<string, PayoutStatusKey> = {
  requested: 'payoutStatusRequested',
  paid: 'payoutStatusPaid',
  rejected: 'payoutStatusRejected'
};

const CARD_STYLES = 'rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 px-4 py-3';
const INPUT_STYLES =
  'min-h-11 w-full rounded-lg border border-stone-300 dark:border-stone-700 px-3 text-sm text-stone-900 dark:text-stone-100';
const PRIMARY_BUTTON_STYLES =
  'min-h-11 rounded-lg bg-stone-900 dark:bg-stone-100 px-4 text-sm font-medium text-white dark:text-stone-900 hover:bg-stone-800 dark:hover:bg-stone-300 disabled:opacity-60';
const SECONDARY_BUTTON_STYLES =
  'min-h-11 rounded-lg border border-stone-300 dark:border-stone-700 px-3 text-sm font-medium text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800 disabled:opacity-60';

interface AdminPayoutRowProps {
  payout: AdminPayout;
  onUpdated: (payout: AdminPayout) => void;
}

function AdminPayoutRow({payout, onUpdated}: AdminPayoutRowProps) {
  const t = useTranslations('Admin');
  const locale = useLocale();
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  const resolve = async (action: PayoutResolveAction) => {
    setBusy(true);
    setError(false);
    try {
      const trimmedReference = reference.trim();
      const trimmedNote = note.trim();
      onUpdated(
        await resolveAdminPayout(payout.id, {
          action,
          reference: trimmedReference === '' ? null : trimmedReference,
          note: trimmedNote === '' ? null : trimmedNote
        })
      );
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <article className={CARD_STYLES}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-stone-900 dark:text-stone-100">
            {formatMoneyAmount(Number(payout.amount), 'EUR', locale)}
          </h3>
          <p className="text-xs text-stone-500 dark:text-stone-400">
            {t('payoutShop', {id: payout.shop_id})} · {payout.payout_method}
          </p>
          {payout.note !== null && payout.note !== '' && (
            <p className="mt-1 text-xs text-stone-600 dark:text-stone-300">{payout.note}</p>
          )}
          {payout.reference !== null && payout.reference !== '' && (
            <p className="mt-1 text-xs text-stone-600 dark:text-stone-300">
              {t('payoutReferenceLabel')}: <span className="font-mono">{payout.reference}</span>
            </p>
          )}
        </div>
        <span className="rounded-full border border-stone-300 dark:border-stone-700 px-2 py-0.5 text-xs font-medium text-stone-700 dark:text-stone-200">
          {t(PAYOUT_STATUS_KEYS[payout.status] ?? 'payoutStatusRequested')}
        </span>
      </div>

      {payout.status === 'requested' && (
        <div className="mt-3 flex flex-col gap-2">
          <input
            type="text"
            value={reference}
            maxLength={128}
            aria-label={t('payoutReferenceLabel')}
            placeholder={t('payoutReferenceLabel')}
            onChange={(event) => setReference(event.target.value)}
            className={INPUT_STYLES}
          />
          <input
            type="text"
            value={note}
            maxLength={500}
            aria-label={t('payoutNoteLabel')}
            placeholder={t('payoutNoteLabel')}
            onChange={(event) => setNote(event.target.value)}
            className={INPUT_STYLES}
          />
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void resolve('pay')}
              className={PRIMARY_BUTTON_STYLES}
            >
              {t('payoutPay')}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void resolve('reject')}
              className={SECONDARY_BUTTON_STYLES}
            >
              {t('payoutReject')}
            </button>
          </div>
        </div>
      )}

      {error && (
        <p role="alert" className="mt-2 text-xs text-red-700 dark:text-red-300">
          {t('payoutsError')}
        </p>
      )}
    </article>
  );
}

export function AdminPayoutsPanel() {
  const t = useTranslations('Admin');
  const [payouts, setPayouts] = useState<AdminPayout[]>([]);
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'error'>('loading');

  useEffect(() => {
    let cancelled = false;
    fetchAdminPayouts().then(
      (result) => {
        if (!cancelled) {
          setPayouts(result);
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

  const handleUpdated = (updated: AdminPayout) => {
    setPayouts((items) => items.map((payout) => (payout.id === updated.id ? updated : payout)));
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
  if (payouts.length === 0) {
    return (
      <p className="rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 px-4 py-8 text-center text-sm text-stone-600 dark:text-stone-300">
        {t('payoutsEmpty')}
      </p>
    );
  }

  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-sm font-semibold text-stone-900 dark:text-stone-100">{t('payoutsTitle')}</h2>
      <div className="flex flex-col gap-2">
        {payouts.map((payout) => (
          <AdminPayoutRow key={payout.id} payout={payout} onUpdated={handleUpdated} />
        ))}
      </div>
    </section>
  );
}
