'use client';

import {useLocale, useTranslations} from 'next-intl';
import type {ChatMessage} from '@/lib/chat';
import {resolveMediaUrl} from '@/lib/products';

type FeedState = 'idle' | 'loading' | 'ready' | 'error';

interface ChatMessageFeedProps {
  messages: ChatMessage[];
  state: FeedState;
  currentUserId: number | null;
  flagPendingId: number | null;
  onFlag: (messageId: number) => void;
}

function formatTimestamp(value: string, locale: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return new Intl.DateTimeFormat(locale, {dateStyle: 'short', timeStyle: 'short'}).format(date);
}

export function ChatMessageFeed({
  messages,
  state,
  currentUserId,
  flagPendingId,
  onFlag
}: ChatMessageFeedProps) {
  const t = useTranslations('Chat');
  const locale = useLocale();

  if (state === 'loading' || state === 'idle') {
    return (
      <p role="status" className="text-sm text-stone-600 dark:text-stone-300">
        {t('messagesLoading')}
      </p>
    );
  }
  if (state === 'error') {
    return (
      <p role="alert" className="rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950 px-3 py-2 text-sm text-red-800 dark:text-red-200">
        {t('messagesError')}
      </p>
    );
  }
  if (messages.length === 0) {
    return <p className="text-sm text-stone-600 dark:text-stone-300">{t('messagesEmpty')}</p>;
  }

  return (
    <ul className="flex flex-col gap-3">
      {messages.map((message) => {
        const isOwn = currentUserId !== null && message.sender_id === currentUserId;
        return (
          <li key={message.id} className={`flex flex-col gap-1 ${isOwn ? 'items-end' : 'items-start'}`}>
            <div
              className={`max-w-[85%] rounded-xl border px-3 py-2 text-sm ${
                isOwn
                  ? 'border-stone-900 dark:border-stone-100 bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900'
                  : 'border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 text-stone-800 dark:text-stone-100'
              }`}
            >
              {message.body !== '' && <p className="whitespace-pre-line break-words">{message.body}</p>}
              {message.attachment_url !== null && (
                <img
                  src={resolveMediaUrl(message.attachment_url)}
                  alt={t('lastMessageAttachment')}
                  className="mt-1 max-h-72 w-full max-w-xs rounded-lg object-cover"
                />
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-stone-500 dark:text-stone-400">
              <span>{formatTimestamp(message.created_at, locale)}</span>
              {isOwn && <span>{t('you')}</span>}
              {!isOwn && message.is_flagged && <span>{t('flaggedMessage')}</span>}
              {!isOwn && !message.is_flagged && (
                <button
                  type="button"
                  onClick={() => onFlag(message.id)}
                  disabled={flagPendingId === message.id}
                  className="underline hover:no-underline disabled:opacity-60"
                >
                  {t('flagMessage')}
                </button>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
