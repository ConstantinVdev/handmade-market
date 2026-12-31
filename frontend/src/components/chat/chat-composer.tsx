'use client';

import {useRef, useState, type ChangeEvent, type FormEvent} from 'react';
import {useTranslations} from 'next-intl';
import {ChatApiError, MAX_CHAT_MESSAGE_LENGTH} from '@/lib/chat';

interface ChatComposerProps {
  disabled: boolean;
  onSend: (body: string) => Promise<void>;
  onAttach: (file: File) => Promise<void>;
}

export function ChatComposer({disabled, onSend, onAttach}: ChatComposerProps) {
  const t = useTranslations('Chat');
  const [body, setBody] = useState('');
  const [sending, setSending] = useState(false);
  const [attaching, setAttaching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = body.trim();
    if (trimmed === '' || disabled || sending) {
      return;
    }
    setSending(true);
    setError(null);
    try {
      await onSend(trimmed);
      setBody('');
    } catch {
      setError(t('sendError'));
    } finally {
      setSending(false);
    }
  };

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files === null ? null : input.files[0] ?? null;
    input.value = '';
    if (file === null || disabled || attaching) {
      return;
    }
    setAttaching(true);
    setError(null);
    try {
      await onAttach(file);
    } catch (failure) {
      const rejected = failure instanceof ChatApiError && failure.status === 422;
      setError(rejected ? t('attachmentRejected') : t('sendError'));
    } finally {
      setAttaching(false);
    }
  };

  const isBusy = disabled || sending || attaching;

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-2 border-t border-stone-200 dark:border-stone-800 pt-3">
      <label htmlFor="chat-composer" className="text-xs font-medium text-stone-700 dark:text-stone-200">
        {t('composerLabel')}
      </label>
      <textarea
        id="chat-composer"
        value={body}
        rows={2}
        maxLength={MAX_CHAT_MESSAGE_LENGTH}
        disabled={disabled}
        onChange={(event) => setBody(event.target.value)}
        placeholder={t('composerPlaceholder')}
        className="w-full rounded-lg border border-stone-300 dark:border-stone-700 px-3 py-2 text-sm text-stone-900 dark:text-stone-100 disabled:bg-stone-100 dark:disabled:bg-stone-800"
      />
      {error !== null && (
        <p role="alert" className="text-xs text-red-700 dark:text-red-300">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="submit"
          disabled={isBusy || body.trim() === ''}
          className="min-h-11 rounded-lg bg-stone-900 dark:bg-stone-100 px-4 text-sm font-medium text-white dark:text-stone-900 hover:bg-stone-800 dark:hover:bg-stone-300 disabled:cursor-not-allowed disabled:bg-stone-300 dark:disabled:bg-stone-700"
        >
          {sending ? t('sending') : t('send')}
        </button>
        <input
          ref={fileInputRef}
          id="chat-attachment"
          type="file"
          accept="image/jpeg,image/png,image/webp"
          className="sr-only"
          onChange={handleFileChange}
        />
        <label
          htmlFor="chat-attachment"
          aria-disabled={isBusy}
          className={`inline-flex min-h-11 cursor-pointer items-center rounded-lg border border-stone-300 dark:border-stone-700 px-3 text-sm font-medium text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800 ${
            isBusy ? 'pointer-events-none opacity-60' : ''
          }`}
        >
          {attaching ? t('attaching') : t('attachPhoto')}
        </label>
        <span className="text-xs text-stone-500 dark:text-stone-400">{t('attachmentHint')}</span>
      </div>
    </form>
  );
}
