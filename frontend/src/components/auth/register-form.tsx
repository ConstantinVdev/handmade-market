'use client';

import {useState, type FormEvent} from 'react';
import {useTranslations} from 'next-intl';
import {Link, useRouter} from '@/i18n/navigation';
import {AuthApiError, registerAccount} from '@/lib/auth';

type RegisterMessageKey = 'emailTaken' | 'invalidInput' | 'genericError';
type RegisterErrorKey = RegisterMessageKey | 'networkError';

function mapRegisterError(error: unknown): RegisterErrorKey {
  if (!(error instanceof AuthApiError)) {
    return 'networkError';
  }
  if (error.status === 409) {
    return 'emailTaken';
  }
  if (error.status === 400 || error.status === 422) {
    return 'invalidInput';
  }
  return 'genericError';
}

export function RegisterForm() {
  const t = useTranslations('Register');
  const tAuth = useTranslations('Auth');
  const router = useRouter();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [gdprAccepted, setGdprAccepted] = useState(false);
  const [marketingOptIn, setMarketingOptIn] = useState(false);
  const [errorKey, setErrorKey] = useState<RegisterErrorKey | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSucceeded, setIsSucceeded] = useState(false);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setErrorKey(null);
    setIsSubmitting(true);
    try {
      await registerAccount({email, password, gdprAccepted, marketingOptIn});
      setIsSucceeded(true);
      router.replace('/');
    } catch (error) {
      setErrorKey(mapRegisterError(error));
    } finally {
      setIsSubmitting(false);
    }
  };

  const errorMessage =
    errorKey === null ? null : errorKey === 'networkError' ? tAuth('networkError') : t(errorKey);

  return (
    <section className="mx-auto w-full max-w-md px-4 py-10 sm:px-6 sm:py-16">
      <h1 className="text-2xl font-semibold tracking-tight text-stone-900 dark:text-stone-100 sm:text-3xl">{t('title')}</h1>
      <p className="mt-2 text-sm text-stone-700 dark:text-stone-200 sm:text-base">{t('subtitle')}</p>
      {isSucceeded && (
        <p role="status" className="mt-4 rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950 px-3 py-2 text-sm text-emerald-900 dark:text-emerald-100">
          {t('success')}
        </p>
      )}
      {errorMessage !== null && (
        <p role="alert" className="mt-4 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950 px-3 py-2 text-sm text-red-800 dark:text-red-200">
          {errorMessage}
        </p>
      )}

      <form
        onSubmit={handleSubmit}
        className="mt-6 flex flex-col gap-4 rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 p-4 sm:p-6"
      >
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
        <label className="flex flex-col gap-1 text-sm font-medium text-stone-700 dark:text-stone-200">
          {tAuth('passwordLabel')}
          <input
            type="password"
            name="password"
            required
            minLength={8}
            maxLength={128}
            autoComplete="new-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            className="min-h-11 rounded-lg border border-stone-300 dark:border-stone-700 px-3 text-base font-normal text-stone-900 dark:text-stone-100 sm:text-sm"
          />
          <span className="text-xs font-normal text-stone-500 dark:text-stone-400">{t('passwordHint')}</span>
        </label>
        <label className="flex items-start gap-3 text-sm text-stone-700 dark:text-stone-200">
          <input
            type="checkbox"
            name="gdpr"
            required
            checked={gdprAccepted}
            onChange={(event) => setGdprAccepted(event.target.checked)}
            className="mt-0.5 h-5 w-5 shrink-0 rounded border-stone-300 dark:border-stone-700"
          />
          <span>{t('gdprLabel')}</span>
        </label>
        <label className="flex items-start gap-3 text-sm text-stone-700 dark:text-stone-200">
          <input
            type="checkbox"
            name="marketing"
            checked={marketingOptIn}
            onChange={(event) => setMarketingOptIn(event.target.checked)}
            className="mt-0.5 h-5 w-5 shrink-0 rounded border-stone-300 dark:border-stone-700"
          />
          <span>{t('marketingLabel')}</span>
        </label>
        <button
          type="submit"
          disabled={isSubmitting || isSucceeded}
          className="min-h-11 rounded-lg bg-stone-900 dark:bg-stone-100 px-4 text-sm font-medium text-white dark:text-stone-900 hover:bg-stone-800 dark:hover:bg-stone-300 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {isSubmitting ? t('submitting') : t('submit')}
        </button>
      </form>

      <p className="mt-6 text-sm text-stone-600 dark:text-stone-300">
        {t('hasAccount')}{' '}
        <Link href="/login" className="font-medium text-stone-900 dark:text-stone-100 underline">
          {t('toLogin')}
        </Link>
      </p>
    </section>
  );
}
