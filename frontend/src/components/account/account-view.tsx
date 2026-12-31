'use client';

import {useState} from 'react';
import {useTranslations} from 'next-intl';
import {AccountDataPanel} from '@/components/account/account-data-panel';
import {AccountSessionsPanel} from '@/components/account/account-sessions-panel';
import {Link} from '@/i18n/navigation';
import {useAuthSession} from '@/lib/use-auth-session';

type RoleKey = 'roleBuyer' | 'roleMaster' | 'roleSuperadmin';

const ROLE_KEYS: Record<string, RoleKey> = {
  buyer: 'roleBuyer',
  master: 'roleMaster',
  superadmin: 'roleSuperadmin'
};

export function AccountView() {
  const t = useTranslations('Account');
  const {user, status} = useAuthSession();
  const [anonymized, setAnonymized] = useState(false);

  if (anonymized) {
    return (
      <div className="rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 px-4 py-10 text-center">
        <p className="text-sm font-medium text-stone-900 dark:text-stone-100">{t('anonymizeSuccess')}</p>
        <Link
          href="/login"
          className="mt-4 inline-flex min-h-11 items-center rounded-lg bg-stone-900 dark:bg-stone-100 px-4 text-sm font-medium text-white dark:text-stone-900 hover:bg-stone-800 dark:hover:bg-stone-300"
        >
          {t('toLogin')}
        </Link>
      </div>
    );
  }

  if (status === 'loading') {
    return (
      <p role="status" className="text-sm text-stone-600 dark:text-stone-300">
        {t('loading')}
      </p>
    );
  }

  if (status === 'guest' || user === null) {
    return (
      <div className="rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950 px-4 py-6 text-center">
        <p className="text-sm font-medium text-amber-900 dark:text-amber-200">{t('loginRequired')}</p>
        <Link
          href="/login"
          className="mt-4 inline-flex min-h-11 items-center rounded-lg bg-stone-900 dark:bg-stone-100 px-4 text-sm font-medium text-white dark:text-stone-900 hover:bg-stone-800 dark:hover:bg-stone-300"
        >
          {t('toLogin')}
        </Link>
      </div>
    );
  }

  const roleKey = ROLE_KEYS[user.role] ?? 'roleBuyer';

  return (
    <div className="flex flex-col gap-4">
      <section aria-label={t('profileTitle')} className="rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 p-4">
        <h2 className="text-base font-semibold text-stone-900 dark:text-stone-100">{t('profileTitle')}</h2>
        <dl className="mt-3 flex flex-col gap-2 text-sm sm:flex-row sm:flex-wrap sm:gap-8">
          <div>
            <dt className="text-xs text-stone-500 dark:text-stone-400">{t('emailLabel')}</dt>
            <dd className="break-all font-medium text-stone-900 dark:text-stone-100">{user.email}</dd>
          </div>
          <div>
            <dt className="text-xs text-stone-500 dark:text-stone-400">{t('roleLabel')}</dt>
            <dd className="font-medium text-stone-900 dark:text-stone-100">{t(roleKey)}</dd>
          </div>
        </dl>
      </section>

      <section
        aria-label={t('passwordTitle')}
        className="flex flex-col gap-2 rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 p-4"
      >
        <h2 className="text-base font-semibold text-stone-900 dark:text-stone-100">{t('passwordTitle')}</h2>
        <p className="text-xs text-stone-600 dark:text-stone-300">{t('passwordHint')}</p>
        <Link
          href="/reset-password"
          className="min-h-11 self-start rounded-lg border border-stone-300 dark:border-stone-700 px-3 py-2 text-sm font-medium text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800"
        >
          {t('passwordResetLink')}
        </Link>
      </section>

      <AccountSessionsPanel />
      <AccountDataPanel onAnonymized={() => setAnonymized(true)} />
    </div>
  );
}
