'use client';

import {useEffect, useState, type FormEvent} from 'react';
import {useTranslations} from 'next-intl';
import {Link} from '@/i18n/navigation';
import {
  ReviewsAccountApiError,
  confirmPasswordReset,
  requestPasswordReset
} from '@/lib/reviews-account';

type ResetMode = 'request' | 'confirm';

type ErrorKey = 'invalidToken' | 'invalidInput' | 'genericError' | 'networkError';

const MIN_PASSWORD_LENGTH = 8;

function mapFailure(failure: unknown, mode: ResetMode): ErrorKey {
  if (!(failure instanceof ReviewsAccountApiError)) {
    return 'networkError';
  }
  if (mode === 'confirm' && failure.status === 400) {
    return 'invalidToken';
  }
  if (failure.status === 400 || failure.status === 422) {
    return 'invalidInput';
  }
  return 'genericError';
}

export function ResetPasswordForm() {
  const t = useTranslations('ResetPassword');
  const tAuth = useTranslations('Auth');
  const [mode, setMode] = useState<ResetMode>('request');
  const [token, setToken] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorKey, setErrorKey] = useState<ErrorKey | null>(null);
  const [linkSent, setLinkSent] = useState(false);
  const [updated, setUpdated] = useState(false);

  useEffect(() => {
    const raw = new URLSearchParams(window.location.search).get('token');
    if (raw !== null && raw !== '') {
      setToken(raw);
      setMode('confirm');
    }
  }, []);

  const handleRequest = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting) {
      return;
    }
    setSubmitting(true);
    setErrorKey(null);
    setLinkSent(false);
    try {
      await requestPasswordReset(email.trim());
      setLinkSent(true);
      setEmail('');
    } catch (failure) {
      setErrorKey(mapFailure(failure, 'request'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirm = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting) {
      return;
    }
    if (password.length < MIN_PASSWORD_LENGTH) {
      setErrorKey('invalidInput');
      return;
    }
    setSubmitting(true);
    setErrorKey(null);
    try {
      await confirmPasswordReset(token, password);
      setUpdated(true);
      setPassword('');
    } catch (failure) {
      setErrorKey(mapFailure(failure, 'confirm'));
    } finally {
      setSubmitting(false);
    }
  };

  const errorMessage =
    errorKey === null ? null : errorKey === 'networkError' ? tAuth('networkError') : t(errorKey);

  return (
    <div className="flex flex-col gap-4">
      {mode === 'confirm' ? (
        <form onSubmit={handleConfirm} className="flex flex-col gap-4 rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 p-4 sm:p-6">
          <h2 className="text-lg font-semibold text-stone-900 dark:text-stone-100">{t('confirmTitle')}</h2>
          <label className="flex flex-col gap-1 text-sm font-medium text-stone-700 dark:text-stone-200">
            {t('newPasswordLabel')}
            <input
              type="password"
              name="new-password"
              required
              minLength={MIN_PASSWORD_LENGTH}
              autoComplete="new-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className="min-h-11 rounded-lg border border-stone-300 dark:border-stone-700 px-3 text-base font-normal text-stone-900 dark:text-stone-100 sm:text-sm"
            />
            <span className="text-xs font-normal text-stone-500 dark:text-stone-400">{t('passwordHint')}</span>
          </label>
          <button
            type="submit"
            disabled={submitting}
            className="min-h-11 rounded-lg bg-stone-900 dark:bg-stone-100 px-4 text-sm font-medium text-white dark:text-stone-900 hover:bg-stone-800 dark:hover:bg-stone-300 disabled:opacity-60"
          >
            {submitting ? t('confirming') : t('confirmSubmit')}
          </button>
        </form>
      ) : (
        <form onSubmit={handleRequest} className="flex flex-col gap-4 rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 p-4 sm:p-6">
          <label className="flex flex-col gap-1 text-sm font-medium text-stone-700 dark:text-stone-200">
            {tAuth('emailLabel')}
            <input
              type="email"
              name="email"
              required
              autoComplete="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              className="min-h-11 rounded-lg border border-stone-300 dark:border-stone-700 px-3 text-base font-normal text-stone-900 dark:text-stone-100 sm:text-sm"
            />
          </label>
          <button
            type="submit"
            disabled={submitting}
            className="min-h-11 rounded-lg bg-stone-900 dark:bg-stone-100 px-4 text-sm font-medium text-white dark:text-stone-900 hover:bg-stone-800 dark:hover:bg-stone-300 disabled:opacity-60"
          >
            {submitting ? t('requesting') : t('requestSubmit')}
          </button>
        </form>
      )}

      {errorMessage !== null && (
        <p role="alert" className="rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950 px-3 py-2 text-sm text-red-800 dark:text-red-200">
          {errorMessage}
        </p>
      )}
      {linkSent && (
        <p role="status" className="rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950 px-3 py-2 text-sm text-emerald-800 dark:text-emerald-200">
          {t('requestSuccess')}
        </p>
      )}
      {updated && (
        <p role="status" className="rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950 px-3 py-2 text-sm text-emerald-800 dark:text-emerald-200">
          {t('success')}
        </p>
      )}

      <p className="text-sm text-stone-600 dark:text-stone-300">
        <Link href="/login" className="font-medium text-stone-900 dark:text-stone-100 underline">
          {t('toLogin')}
        </Link>
      </p>
    </div>
  );
}
