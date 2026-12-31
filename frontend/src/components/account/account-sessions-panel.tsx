'use client';

import {useEffect, useState} from 'react';
import {useLocale, useTranslations} from 'next-intl';
import {fetchActiveSessions, revokeAllSessions, revokeSessionById, type ActiveSession} from '@/lib/reviews-account';

type LoadState = 'loading' | 'ready' | 'error';

function formatDate(value: string, locale: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return new Intl.DateTimeFormat(locale, {dateStyle: 'medium', timeStyle: 'short'}).format(date);
}

export function AccountSessionsPanel() {
  const t = useTranslations('Account');
  const locale = useLocale();
  const [sessions, setSessions] = useState<ActiveSession[]>([]);
  const [state, setState] = useState<LoadState>('loading');
  const [pendingId, setPendingId] = useState<number | null>(null);
  const [revokingAll, setRevokingAll] = useState(false);
  const [error, setError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setState('loading');
    fetchActiveSessions().then(
      (result) => {
        if (!cancelled) {
          setSessions(result);
          setState('ready');
        }
      },
      () => {
        if (!cancelled) {
          setState('error');
        }
      }
    );
    return () => {
      cancelled = true;
    };
  }, []);

  const handleRevoke = async (sessionId: number) => {
    if (pendingId !== null || revokingAll) {
      return;
    }
    setPendingId(sessionId);
    setError(false);
    try {
      await revokeSessionById(sessionId);
      setSessions((previous) => previous.filter((session) => session.id !== sessionId));
    } catch {
      setError(true);
    } finally {
      setPendingId(null);
    }
  };

  const handleRevokeAll = async () => {
    if (revokingAll || pendingId !== null) {
      return;
    }
    setRevokingAll(true);
    setError(false);
    try {
      await revokeAllSessions();
      setSessions([]);
    } catch {
      setError(true);
    } finally {
      setRevokingAll(false);
    }
  };

  return (
    <section aria-label={t('sessionsTitle')} className="rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 p-4">
      <h2 className="text-base font-semibold text-stone-900 dark:text-stone-100">{t('sessionsTitle')}</h2>
      <p className="mt-1 text-xs text-stone-600 dark:text-stone-300">{t('sessionsHint')}</p>

      {state === 'loading' && (
        <p role="status" className="mt-3 text-sm text-stone-600 dark:text-stone-300">
          {t('loading')}
        </p>
      )}
      {state === 'error' && (
        <p role="alert" className="mt-3 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950 px-3 py-2 text-sm text-red-800 dark:text-red-200">
          {t('sessionsLoadError')}
        </p>
      )}
      {state === 'ready' && sessions.length === 0 && (
        <p className="mt-3 text-sm text-stone-600 dark:text-stone-300">{t('sessionsEmpty')}</p>
      )}
      {state === 'ready' && sessions.length > 0 && (
        <ul className="mt-3 flex flex-col divide-y divide-stone-100 dark:divide-stone-800">
          {sessions.map((session) => (
            <li key={session.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-stone-900 dark:text-stone-100">
                  {session.device_info ?? t('sessionDeviceUnknown')}
                </p>
                <p className="text-xs text-stone-500 dark:text-stone-400">
                  {t('sessionCreatedAt', {date: formatDate(session.created_at, locale)})} ·{' '}
                  {t('sessionExpiresAt', {date: formatDate(session.expires_at, locale)})}
                </p>
              </div>
              <button
                type="button"
                onClick={() => handleRevoke(session.id)}
                disabled={pendingId === session.id || revokingAll}
                className="min-h-11 rounded-lg border border-stone-300 dark:border-stone-700 px-3 text-sm font-medium text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800 disabled:opacity-60"
              >
                {pendingId === session.id ? t('revoking') : t('revoke')}
              </button>
            </li>
          ))}
        </ul>
      )}

      {error && (
        <p role="alert" className="mt-2 text-xs text-red-700 dark:text-red-300">
          {t('revokeError')}
        </p>
      )}
      {state === 'ready' && sessions.length > 0 && (
        <button
          type="button"
          onClick={handleRevokeAll}
          disabled={revokingAll || pendingId !== null}
          className="mt-3 min-h-11 rounded-lg border border-stone-300 dark:border-stone-700 px-3 text-sm font-medium text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800 disabled:opacity-60"
        >
          {revokingAll ? t('revokingAll') : t('revokeAll')}
        </button>
      )}
    </section>
  );
}
