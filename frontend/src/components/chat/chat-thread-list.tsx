'use client';

import {useLocale, useTranslations} from 'next-intl';
import type {ChatThread} from '@/lib/chat';

interface ChatThreadListProps {
  threads: ChatThread[];
  activeThreadId: number | null;
  onSelect: (threadId: number) => void;
}

function formatTimestamp(value: string, locale: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return new Intl.DateTimeFormat(locale, {dateStyle: 'short', timeStyle: 'short'}).format(date);
}

export function ChatThreadList({threads, activeThreadId, onSelect}: ChatThreadListProps) {
  const t = useTranslations('Chat');
  const tHeader = useTranslations('Header');
  const locale = useLocale();

  return (
    <section
      aria-label={t('threadsTitle')}
      className="rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 lg:max-h-[32rem] lg:overflow-y-auto"
    >
      <h2 className="border-b border-stone-200 dark:border-stone-800 px-3 py-2 text-sm font-semibold text-stone-900 dark:text-stone-100">
        {t('threadsTitle')}
      </h2>
      <ul className="divide-y divide-stone-100 dark:divide-stone-800">
        {threads.map((thread) => {
          const isActive = thread.id === activeThreadId;
          const preview =
            thread.last_message_preview ??
            (thread.last_message_has_attachment ? t('lastMessageAttachment') : t('noPreview'));
          return (
            <li key={thread.id}>
              <button
                type="button"
                aria-current={isActive ? 'true' : undefined}
                onClick={() => onSelect(thread.id)}
                className={`flex min-h-11 w-full flex-col gap-0.5 px-3 py-2 text-left ${
                  isActive ? 'bg-stone-100 dark:bg-stone-800' : 'hover:bg-stone-50 dark:hover:bg-stone-950'
                }`}
              >
                <span className="flex items-start justify-between gap-2">
                  <span className="min-w-0 truncate text-sm font-medium text-stone-900 dark:text-stone-100">
                    {thread.counterpart_name}
                  </span>
                  {thread.unread_count > 0 && (
                    <span
                      aria-label={tHeader('messagesUnread', {count: thread.unread_count})}
                      className="inline-flex min-w-5 shrink-0 items-center justify-center rounded-full bg-stone-900 dark:bg-stone-100 px-1.5 text-xs font-semibold text-white dark:text-stone-900"
                    >
                      {thread.unread_count}
                    </span>
                  )}
                </span>
                <span className="truncate text-xs text-stone-600 dark:text-stone-300">{preview}</span>
                <span className="text-xs text-stone-400 dark:text-stone-500">
                  {formatTimestamp(thread.last_message_at, locale)}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
