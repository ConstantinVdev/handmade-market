'use client';

import {useEffect, useState} from 'react';
import {useTranslations} from 'next-intl';
import {fetchHealth, getApiBaseUrl} from '@/lib/api';

type ConnectionStatus = 'checking' | 'online' | 'offline';

const STATUS_STYLES: Record<ConnectionStatus, string> = {
  checking: 'border-amber-200 dark:border-amber-900 bg-amber-100 dark:bg-amber-900 text-amber-900 dark:text-amber-200',
  online: 'border-emerald-200 dark:border-emerald-900 bg-emerald-100 dark:bg-emerald-900 text-emerald-900 dark:text-emerald-100',
  offline: 'border-red-200 dark:border-red-900 bg-red-100 dark:bg-red-900 text-red-900 dark:text-red-100'
};

const STATUS_DOT_STYLES: Record<ConnectionStatus, string> = {
  checking: 'bg-amber-500',
  online: 'bg-emerald-500',
  offline: 'bg-red-500'
};

export function ApiStatus() {
  const t = useTranslations('Home');
  const [status, setStatus] = useState<ConnectionStatus>('checking');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setStatus('checking');

    fetchHealth(controller.signal).then(
      () => setStatus('online'),
      () => {
        if (!controller.signal.aborted) {
          setStatus('offline');
        }
      }
    );

    return () => controller.abort();
  }, [attempt]);

  const statusLabel = {
    checking: t('statusChecking'),
    online: t('statusOnline'),
    offline: t('statusOffline')
  }[status];

  return (
    <section className="mt-8 rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 p-4 sm:p-6">
      <h2 className="text-base font-semibold text-stone-900 dark:text-stone-100 sm:text-lg">{t('statusTitle')}</h2>
      <p className="mt-1 break-all font-mono text-xs text-stone-500 dark:text-stone-400 sm:text-sm">
        {t('endpointLabel')}: {getApiBaseUrl()}/api/health
      </p>
      <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <span
          role="status"
          className={`inline-flex items-center gap-2 self-start rounded-full border px-3 py-1 text-sm font-medium ${STATUS_STYLES[status]}`}
        >
          <span aria-hidden="true" className={`h-2 w-2 rounded-full ${STATUS_DOT_STYLES[status]}`} />
          {statusLabel}
        </span>
        {status === 'offline' && (
          <button
            type="button"
            onClick={() => setAttempt((value) => value + 1)}
            className="min-h-11 rounded-lg border border-stone-300 dark:border-stone-700 px-4 text-sm font-medium text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800"
          >
            {t('retry')}
          </button>
        )}
      </div>
    </section>
  );
}
