'use client';

import {useEffect, useState} from 'react';
import {useLocale, useTranslations} from 'next-intl';
import {fetchAdminAuditLogs, type AuditLogEntry} from '@/lib/admin-ops';

const MAX_DETAILS_LENGTH = 120;

function formatDateTime(value: string, locale: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return new Intl.DateTimeFormat(locale, {dateStyle: 'medium', timeStyle: 'short'}).format(date);
}

function detailsSummary(details: Record<string, unknown>): string {
  let text: string;
  try {
    text = JSON.stringify(details);
  } catch {
    return '';
  }
  if (text === undefined) {
    return '';
  }
  return text.length > MAX_DETAILS_LENGTH ? `${text.slice(0, MAX_DETAILS_LENGTH)}…` : text;
}

export function AdminAuditPanel() {
  const t = useTranslations('Admin');
  const locale = useLocale();
  const [entries, setEntries] = useState<AuditLogEntry[]>([]);
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'error'>('loading');

  useEffect(() => {
    let cancelled = false;
    fetchAdminAuditLogs().then(
      (result) => {
        if (!cancelled) {
          setEntries(result);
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
  if (entries.length === 0) {
    return (
      <p className="rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 px-4 py-8 text-center text-sm text-stone-600 dark:text-stone-300">
        {t('auditEmpty')}
      </p>
    );
  }

  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-sm font-semibold text-stone-900 dark:text-stone-100">{t('auditTitle')}</h2>
      <div className="overflow-x-auto rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900">
        <table className="w-full min-w-[40rem] text-left text-sm">
          <thead className="border-b border-stone-200 dark:border-stone-800 text-xs uppercase text-stone-500 dark:text-stone-400">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">{t('auditCreatedAt')}</th>
              <th scope="col" className="px-3 py-2 font-medium">{t('auditAction')}</th>
              <th scope="col" className="px-3 py-2 font-medium">{t('auditTarget')}</th>
              <th scope="col" className="px-3 py-2 font-medium">{t('auditActor')}</th>
              <th scope="col" className="px-3 py-2 font-medium">{t('auditDetails')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-100 dark:divide-stone-800">
            {entries.map((entry) => (
              <tr key={entry.id}>
                <td className="px-3 py-2 whitespace-nowrap text-xs text-stone-600 dark:text-stone-300">
                  {formatDateTime(entry.created_at, locale)}
                </td>
                <td className="px-3 py-2 text-xs font-medium text-stone-900 dark:text-stone-100">{entry.action}</td>
                <td className="px-3 py-2 text-xs text-stone-600 dark:text-stone-300">
                  {entry.target_type} #{entry.target_id}
                </td>
                <td className="px-3 py-2 text-xs text-stone-600 dark:text-stone-300">
                  {entry.actor_id === null ? t('auditSystem') : `#${entry.actor_id}`}
                </td>
                <td className="px-3 py-2 font-mono text-xs text-stone-500 dark:text-stone-400">
                  {detailsSummary(entry.details)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
