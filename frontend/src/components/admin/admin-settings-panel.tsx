'use client';

import {useEffect, useState, type FormEvent} from 'react';
import {useLocale, useTranslations} from 'next-intl';
import {fetchAdminSettings, updateAdminSettings, type PlatformSettings} from '@/lib/admin-ops';

const INPUT_STYLES =
  'min-h-11 w-full rounded-lg border border-stone-300 dark:border-stone-700 px-3 text-sm text-stone-900 dark:text-stone-100';
const PRIMARY_BUTTON_STYLES =
  'min-h-11 rounded-lg bg-stone-900 dark:bg-stone-100 px-4 text-sm font-medium text-white dark:text-stone-900 hover:bg-stone-800 dark:hover:bg-stone-300 disabled:opacity-60';

function formatDate(value: string, locale: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return new Intl.DateTimeFormat(locale, {dateStyle: 'medium'}).format(date);
}

export function AdminSettingsPanel() {
  const t = useTranslations('Admin');
  const locale = useLocale();
  const [settings, setSettings] = useState<PlatformSettings | null>(null);
  const [rate, setRate] = useState('');
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<'success' | 'error' | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchAdminSettings().then(
      (result) => {
        if (!cancelled) {
          setSettings(result);
          setRate(result.default_commission_rate);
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

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = rate.trim();
    const value = Number(trimmed);
    if (trimmed === '' || !Number.isFinite(value) || value < 0 || value > 100) {
      setNotice('error');
      return;
    }
    setSaving(true);
    setNotice(null);
    try {
      const updated = await updateAdminSettings(trimmed);
      setSettings(updated);
      setRate(updated.default_commission_rate);
      setNotice('success');
    } catch {
      setNotice('error');
    } finally {
      setSaving(false);
    }
  };

  if (loadState === 'error') {
    return (
      <p role="alert" className="rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950 px-3 py-2 text-sm text-red-800 dark:text-red-200">
        {t('loadError')}
      </p>
    );
  }
  if (settings === null) {
    return (
      <p role="status" className="text-sm text-stone-600 dark:text-stone-300">
        {t('loading')}
      </p>
    );
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="flex max-w-md flex-col gap-3 rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 px-4 py-4"
    >
      <h2 className="text-sm font-semibold text-stone-900 dark:text-stone-100">{t('settingsTitle')}</h2>
      <div>
        <label htmlFor="default-commission" className="block text-xs font-medium text-stone-700 dark:text-stone-200">
          {t('settingsCommissionLabel')}
        </label>
        <input
          id="default-commission"
          type="number"
          inputMode="decimal"
          min="0"
          max="100"
          step="0.01"
          value={rate}
          onChange={(event) => setRate(event.target.value)}
          className={`mt-1 ${INPUT_STYLES}`}
        />
      </div>
      <p className="text-xs text-stone-500 dark:text-stone-400">
        {t('settingsUpdatedAt', {date: formatDate(settings.updated_at, locale)})}
      </p>
      {notice === 'success' && (
        <p role="status" className="text-xs text-green-700 dark:text-green-300">
          {t('saved')}
        </p>
      )}
      {notice === 'error' && (
        <p role="alert" className="text-xs text-red-700 dark:text-red-300">
          {t('saveError')}
        </p>
      )}
      <div>
        <button type="submit" disabled={saving} className={PRIMARY_BUTTON_STYLES}>
          {saving ? t('saving') : t('save')}
        </button>
      </div>
    </form>
  );
}
