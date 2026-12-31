'use client';

import {useEffect, useState, type FormEvent} from 'react';
import {useTranslations} from 'next-intl';
import {Link, useRouter} from '@/i18n/navigation';
import {
  AuthApiError,
  buildOAuthAuthorizeUrl,
  getOAuthProviderSettings,
  loginWithOAuth,
  loginWithPassword,
  type OAuthProvider
} from '@/lib/auth';

type LoginMessageKey =
  | 'invalidCredentials'
  | 'inactive'
  | 'invalidInput'
  | 'genericError'
  | 'oauthFailed'
  | 'oauthEmailMissing'
  | 'oauthInactive'
  | 'oauthNotConfigured'
  | 'oauthUnexpectedState';

type LoginErrorKey = LoginMessageKey | 'networkError';

const OAUTH_PROVIDERS: readonly OAuthProvider[] = ['google', 'meta'];

function currentPathUrl(): string {
  return `${window.location.origin}${window.location.pathname}`;
}

function mapLoginError(error: unknown): LoginErrorKey {
  if (!(error instanceof AuthApiError)) {
    return 'networkError';
  }
  if (error.status === 401) {
    return 'invalidCredentials';
  }
  if (error.status === 403) {
    return 'inactive';
  }
  if (error.status === 400 || error.status === 422) {
    return 'invalidInput';
  }
  return 'genericError';
}

function mapOAuthError(error: unknown): LoginErrorKey {
  if (!(error instanceof AuthApiError)) {
    return 'networkError';
  }
  if (error.status === 503 || error.status === 404) {
    return error.status === 503 ? 'oauthNotConfigured' : 'oauthUnexpectedState';
  }
  if (error.status === 403) {
    return 'oauthInactive';
  }
  if (error.status === 400) {
    return error.detail.toLowerCase().includes('email') ? 'oauthEmailMissing' : 'oauthFailed';
  }
  return 'oauthFailed';
}

export function LoginForm() {
  const t = useTranslations('Login');
  const tAuth = useTranslations('Auth');
  const router = useRouter();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errorKey, setErrorKey] = useState<LoginErrorKey | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isOAuthPending, setIsOAuthPending] = useState(false);
  const [oauthReady, setOAuthReady] = useState<Record<OAuthProvider, boolean>>({google: true, meta: true});

  useEffect(() => {
    setOAuthReady({
      google: getOAuthProviderSettings('google') !== null,
      meta: getOAuthProviderSettings('meta') !== null
    });
  }, []);

  useEffect(() => {
    const search = new URLSearchParams(window.location.search);
    const code = search.get('code');
    const oauthError = search.get('error');
    if (code === null && oauthError === null) {
      return;
    }
    const redirectUri = currentPathUrl();
    // The one-time authorization code must not survive a page reload.
    window.history.replaceState({}, '', redirectUri);
    if (oauthError !== null) {
      setErrorKey('oauthFailed');
      return;
    }
    if (code === null) {
      return;
    }
    const state = search.get('state');
    if (state !== 'google' && state !== 'meta') {
      setErrorKey('oauthUnexpectedState');
      return;
    }

    setIsOAuthPending(true);
    loginWithOAuth(state, {code, redirectUri, gdprAccepted: true})
      .then(() => router.replace('/'))
      .catch((error: unknown) => setErrorKey(mapOAuthError(error)))
      .finally(() => setIsOAuthPending(false));
  }, [router]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setErrorKey(null);
    setIsSubmitting(true);
    try {
      await loginWithPassword({email, password});
      router.replace('/');
    } catch (error) {
      setErrorKey(mapLoginError(error));
    } finally {
      setIsSubmitting(false);
    }
  };

  const startOAuth = (provider: OAuthProvider) => {
    setErrorKey(null);
    const url = oauthReady[provider] ? buildOAuthAuthorizeUrl(provider, currentPathUrl()) : null;
    if (url === null) {
      setErrorKey('oauthNotConfigured');
      return;
    }
    window.location.assign(url);
  };

  const oauthConfigured = oauthReady.google || oauthReady.meta;
  const errorMessage =
    errorKey === null ? null : errorKey === 'networkError' ? tAuth('networkError') : t(errorKey);
  const isBusy = isSubmitting || isOAuthPending;

  return (
    <section className="mx-auto w-full max-w-md px-4 py-10 sm:px-6 sm:py-16">
      <h1 className="text-2xl font-semibold tracking-tight text-stone-900 dark:text-stone-100 sm:text-3xl">{t('title')}</h1>
      <p className="mt-2 text-sm text-stone-700 dark:text-stone-200 sm:text-base">{t('subtitle')}</p>
      {isOAuthPending && (
        <p role="status" className="mt-4 rounded-lg border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 px-3 py-2 text-sm text-stone-700 dark:text-stone-200">
          {t('oauthProcessing')}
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
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            className="min-h-11 rounded-lg border border-stone-300 dark:border-stone-700 px-3 text-base font-normal text-stone-900 dark:text-stone-100 sm:text-sm"
          />
        </label>
        <button
          type="submit"
          disabled={isBusy}
          className="min-h-11 rounded-lg bg-stone-900 dark:bg-stone-100 px-4 text-sm font-medium text-white dark:text-stone-900 hover:bg-stone-800 dark:hover:bg-stone-300 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {isSubmitting ? t('submitting') : t('submit')}
        </button>
      </form>

      <p className="mt-3 text-sm">
        <Link href="/reset-password" className="font-medium text-stone-900 dark:text-stone-100 underline">
          {t('forgotPassword')}
        </Link>
      </p>

      <div className="mt-6 flex items-center gap-3 text-sm text-stone-500 dark:text-stone-400">
        <span aria-hidden="true" className="h-px flex-1 bg-stone-200 dark:bg-stone-700" />
        {tAuth('orDivider')}
        <span aria-hidden="true" className="h-px flex-1 bg-stone-200 dark:bg-stone-700" />
      </div>

      <div className="mt-4 flex flex-col gap-3">
        {OAUTH_PROVIDERS.map((provider) => (
          <button
            key={provider}
            type="button"
            onClick={() => startOAuth(provider)}
            disabled={isBusy || !oauthReady[provider]}
            className="min-h-11 rounded-lg border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-900 px-4 text-sm font-medium text-stone-800 dark:text-stone-100 hover:bg-stone-50 dark:hover:bg-stone-950 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {provider === 'google' ? t('oauthGoogle') : t('oauthMeta')}
          </button>
        ))}
        {oauthConfigured ? (
          <p className="text-xs text-stone-500 dark:text-stone-400">{t('oauthConsentNotice')}</p>
        ) : (
          <p role="note" className="rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950 px-3 py-2 text-sm text-amber-900 dark:text-amber-200">
            {t('oauthNotConfigured')}
          </p>
        )}
      </div>

      <p className="mt-6 text-sm text-stone-600 dark:text-stone-300">
        {t('noAccount')}{' '}
        <Link href="/register" className="font-medium text-stone-900 dark:text-stone-100 underline">
          {t('toRegister')}
        </Link>
      </p>
    </section>
  );
}

