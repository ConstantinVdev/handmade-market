'use client';

import {useState, type FormEvent} from 'react';
import {useTranslations} from 'next-intl';
import {
  GDPR_ANONYMIZE_CONFIRM_WORD,
  anonymizeMyAccount,
  downloadGdprExportJson
} from '@/lib/reviews-account';

interface AccountDataPanelProps {
  onAnonymized: () => void;
}

export function AccountDataPanel({onAnonymized}: AccountDataPanelProps) {
  const t = useTranslations('Account');
  const [exporting, setExporting] = useState(false);
  const [exportFailed, setExportFailed] = useState(false);
  const [confirmWord, setConfirmWord] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<'mismatch' | 'error' | null>(null);

  const handleExport = async () => {
    if (exporting) {
      return;
    }
    setExporting(true);
    setExportFailed(false);
    try {
      await downloadGdprExportJson();
    } catch {
      setExportFailed(true);
    } finally {
      setExporting(false);
    }
  };

  const handleDelete = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (deleting) {
      return;
    }
    if (confirmWord.trim() !== GDPR_ANONYMIZE_CONFIRM_WORD) {
      setDeleteError('mismatch');
      return;
    }
    setDeleting(true);
    setDeleteError(null);
    try {
      await anonymizeMyAccount();
      onAnonymized();
    } catch {
      setDeleteError('error');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <section aria-label={t('dataTitle')} className="flex flex-col gap-4 rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 p-4">
      <div>
        <h2 className="text-base font-semibold text-stone-900 dark:text-stone-100">{t('dataTitle')}</h2>
        <p className="mt-1 text-xs text-stone-600 dark:text-stone-300">{t('dataHint')}</p>
      </div>

      <div className="flex flex-col gap-1">
        <button
          type="button"
          onClick={handleExport}
          disabled={exporting}
          className="min-h-11 self-start rounded-lg border border-stone-300 dark:border-stone-700 px-3 text-sm font-medium text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800 disabled:opacity-60"
        >
          {exporting ? t('exporting') : t('exportJson')}
        </button>
        {exportFailed && (
          <p role="alert" className="text-xs text-red-700 dark:text-red-300">
            {t('exportError')}
          </p>
        )}
      </div>

      <form onSubmit={handleDelete} className="flex flex-col gap-2 border-t border-stone-100 dark:border-stone-800 pt-4">
        <h3 className="text-sm font-semibold text-rose-800 dark:text-rose-200">{t('anonymizeTitle')}</h3>
        <p className="text-xs text-stone-600 dark:text-stone-300">{t('anonymizeHint')}</p>
        <label htmlFor="account-confirm-word" className="text-xs font-medium text-stone-700 dark:text-stone-200">
          {t('anonymizeConfirmLabel')}
        </label>
        <input
          id="account-confirm-word"
          type="text"
          value={confirmWord}
          autoComplete="off"
          onChange={(event) => setConfirmWord(event.target.value)}
          placeholder={t('anonymizeConfirmPlaceholder')}
          className="min-h-11 w-full max-w-xs rounded-lg border border-stone-300 dark:border-stone-700 px-3 text-sm text-stone-900 dark:text-stone-100 sm:w-48"
        />
        {deleteError !== null && (
          <p role="alert" className="text-xs text-red-700 dark:text-red-300">
            {deleteError === 'mismatch' ? t('anonymizeMismatch') : t('anonymizeError')}
          </p>
        )}
        <button
          type="submit"
          disabled={deleting}
          className="min-h-11 self-start rounded-lg border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950 px-3 text-sm font-medium text-rose-800 dark:text-rose-200 hover:bg-rose-100 dark:hover:bg-rose-900 disabled:opacity-60"
        >
          {deleting ? t('anonymizing') : t('anonymizeSubmit')}
        </button>
      </form>
    </section>
  );
}
