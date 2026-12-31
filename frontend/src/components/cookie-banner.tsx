'use client';

import {useEffect, useState} from 'react';
import {useTranslations} from 'next-intl';
import {
  COOKIE_CONSENT_STORAGE_KEY,
  readCookieConsent,
  storeCookieConsent,
  type CookieConsentChoice
} from '@/lib/cookie-consent';

export type {CookieConsentChoice};
export {COOKIE_CONSENT_STORAGE_KEY};

export function CookieBanner() {
  const t = useTranslations('CookieBanner');
  const [isVisible, setIsVisible] = useState(false);

  useEffect(() => {
    if (readCookieConsent() === null) {
      setIsVisible(true);
    }
  }, []);

  if (!isVisible) {
    return null;
  }

  const choose = (choice: CookieConsentChoice) => {
    storeCookieConsent(choice);
    setIsVisible(false);
  };

  return (
    <div
      role="region"
      aria-label={t('title')}
      className="fixed inset-x-0 bottom-0 z-50 border-t border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 px-4 py-4 shadow-lg sm:px-6"
    >
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="text-sm text-stone-700 dark:text-stone-200">
          <p className="font-semibold text-stone-900 dark:text-stone-100">{t('title')}</p>
          <p className="mt-1">{t('description')}</p>
        </div>
        <div className="flex shrink-0 flex-col gap-2 sm:flex-row">
          <button
            type="button"
            onClick={() => choose('essential')}
            className="min-h-11 rounded-lg border border-stone-300 dark:border-stone-700 px-4 text-sm font-medium text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800"
          >
            {t('essentialOnly')}
          </button>
          <button
            type="button"
            onClick={() => choose('all')}
            className="min-h-11 rounded-lg bg-stone-900 dark:bg-stone-100 px-4 text-sm font-medium text-white dark:text-stone-900 hover:bg-stone-800 dark:hover:bg-stone-300"
          >
            {t('acceptAll')}
          </button>
        </div>
      </div>
    </div>
  );
}
