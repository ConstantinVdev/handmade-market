'use client';

import {useState, type FormEvent} from 'react';
import {useTranslations} from 'next-intl';
import {requestSubOrderReturn} from '@/lib/admin-ops';

const MIN_REASON_LENGTH = 3;
const MAX_REASON_LENGTH = 64;
const MAX_COMMENT_LENGTH = 1000;

interface ReturnRequestFormProps {
  subOrderId: number;
  onRequested: () => void;
  onCancel: () => void;
}

const SECONDARY_BUTTON_STYLES =
  'min-h-11 rounded-lg border border-stone-300 dark:border-stone-700 px-3 text-sm font-medium text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800';

export function ReturnRequestForm({subOrderId, onRequested, onCancel}: ReturnRequestFormProps) {
  const t = useTranslations('Orders');
  const [reason, setReason] = useState('');
  const [comment, setComment] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmedReason = reason.trim();
    if (trimmedReason.length < MIN_REASON_LENGTH || trimmedReason.length > MAX_REASON_LENGTH) {
      setError(t('returnReasonInvalid'));
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await requestSubOrderReturn(subOrderId, {reason: trimmedReason, comment: comment.trim()});
      onRequested();
    } catch {
      setError(t('returnSubmitError'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="flex flex-col gap-3 border-t border-stone-100 dark:border-stone-800 px-3 py-3"
    >
      <div>
        <label
          htmlFor={`return-reason-${subOrderId}`}
          className="block text-xs font-medium text-stone-700 dark:text-stone-200"
        >
          {t('returnReasonLabel')}
        </label>
        <input
          id={`return-reason-${subOrderId}`}
          type="text"
          value={reason}
          maxLength={MAX_REASON_LENGTH}
          onChange={(event) => setReason(event.target.value)}
          placeholder={t('returnReasonPlaceholder')}
          className="mt-1 min-h-11 w-full rounded-lg border border-stone-300 dark:border-stone-700 px-3 text-sm text-stone-900 dark:text-stone-100"
        />
        <p className="mt-1 text-xs text-stone-500 dark:text-stone-400">{t('returnReasonHint')}</p>
      </div>
      <div>
        <label
          htmlFor={`return-comment-${subOrderId}`}
          className="block text-xs font-medium text-stone-700 dark:text-stone-200"
        >
          {t('returnCommentLabel')}
        </label>
        <textarea
          id={`return-comment-${subOrderId}`}
          value={comment}
          maxLength={MAX_COMMENT_LENGTH}
          rows={2}
          onChange={(event) => setComment(event.target.value)}
          placeholder={t('returnCommentPlaceholder')}
          className="mt-1 w-full rounded-lg border border-stone-300 dark:border-stone-700 px-3 py-2 text-sm text-stone-900 dark:text-stone-100"
        />
      </div>
      {error !== null && (
        <p role="alert" className="text-xs text-red-700 dark:text-red-300">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button
          type="submit"
          disabled={submitting}
          className="min-h-11 rounded-lg bg-stone-900 dark:bg-stone-100 px-4 text-sm font-medium text-white dark:text-stone-900 hover:bg-stone-800 dark:hover:bg-stone-300 disabled:opacity-60"
        >
          {submitting ? t('returnSubmitting') : t('returnSubmit')}
        </button>
        <button type="button" onClick={onCancel} className={SECONDARY_BUTTON_STYLES}>
          {t('returnCancel')}
        </button>
      </div>
    </form>
  );
}
