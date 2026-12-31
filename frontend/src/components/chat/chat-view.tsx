'use client';

import {useEffect, useRef, useState} from 'react';
import {useTranslations} from 'next-intl';
import {ChatComposer} from '@/components/chat/chat-composer';
import {ChatMessageFeed} from '@/components/chat/chat-message-feed';
import {ChatThreadList} from '@/components/chat/chat-thread-list';
import {Link} from '@/i18n/navigation';
import {
  CHAT_POLL_INTERVAL_MS,
  fetchChatThreads,
  fetchThreadMessages,
  flagChatMessage,
  sendThreadMessage,
  uploadThreadAttachment,
  type ChatMessage,
  type ChatThread
} from '@/lib/chat';
import {useAuthSession} from '@/lib/use-auth-session';

type LoadState = 'loading' | 'ready' | 'error';
type FeedState = LoadState | 'idle';

export function ChatView() {
  const t = useTranslations('Chat');
  const {user, status} = useAuthSession();
  const [threads, setThreads] = useState<ChatThread[]>([]);
  const [threadsState, setThreadsState] = useState<LoadState>('loading');
  const [activeThreadId, setActiveThreadId] = useState<number | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [feedState, setFeedState] = useState<FeedState>('idle');
  const [flagPendingId, setFlagPendingId] = useState<number | null>(null);
  const [flagError, setFlagError] = useState(false);
  const activeThreadIdRef = useRef<number | null>(null);

  useEffect(() => {
    activeThreadIdRef.current = activeThreadId;
  }, [activeThreadId]);

  useEffect(() => {
    // The product page sends the user here with ?thread=<id> after opening a chat.
    const raw = new URLSearchParams(window.location.search).get('thread');
    const parsed = raw === null ? Number.NaN : Number.parseInt(raw, 10);
    if (Number.isInteger(parsed) && parsed > 0) {
      setActiveThreadId(parsed);
    }
  }, []);

  useEffect(() => {
    if (status === 'guest') {
      setThreads([]);
      setThreadsState('ready');
      setActiveThreadId(null);
      return;
    }
    if (status !== 'authenticated') {
      return;
    }
    let cancelled = false;
    const refresh = async () => {
      try {
        const inbox = await fetchChatThreads();
        if (cancelled) {
          return;
        }
        setThreads(inbox.threads);
        setThreadsState('ready');
      } catch {
        if (!cancelled) {
          setThreadsState((previous) => (previous === 'ready' ? previous : 'error'));
        }
        return;
      }
      const threadId = activeThreadIdRef.current;
      if (threadId === null) {
        return;
      }
      try {
        const list = await fetchThreadMessages(threadId);
        if (!cancelled) {
          setMessages(list);
          setFeedState('ready');
        }
      } catch {
        if (!cancelled) {
          setFeedState((previous) => (previous === 'ready' ? previous : 'error'));
        }
      }
    };
    void refresh();
    const timer = window.setInterval(() => {
      void refresh();
    }, CHAT_POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [status]);

  useEffect(() => {
    if (status !== 'authenticated' || activeThreadId === null) {
      setMessages([]);
      setFeedState('idle');
      return;
    }
    let cancelled = false;
    setFeedState('loading');
    fetchThreadMessages(activeThreadId).then(
      (list) => {
        if (!cancelled) {
          setMessages(list);
          setFeedState('ready');
        }
      },
      () => {
        if (!cancelled) {
          setFeedState('error');
        }
      }
    );
    return () => {
      cancelled = true;
    };
  }, [status, activeThreadId]);

  const appendMessage = (message: ChatMessage) => {
    setMessages((previous) =>
      previous.some((item) => item.id === message.id) ? previous : [...previous, message]
    );
  };

  const handleSend = async (body: string) => {
    if (activeThreadId === null) {
      return;
    }
    appendMessage(await sendThreadMessage(activeThreadId, body));
  };

  const handleAttach = async (file: File) => {
    if (activeThreadId === null) {
      return;
    }
    appendMessage(await uploadThreadAttachment(activeThreadId, file));
  };

  const handleFlag = async (messageId: number) => {
    setFlagPendingId(messageId);
    setFlagError(false);
    try {
      const flagged = await flagChatMessage(messageId);
      setMessages((previous) => previous.map((item) => (item.id === flagged.id ? flagged : item)));
    } catch {
      setFlagError(true);
    } finally {
      setFlagPendingId(null);
    }
  };

  if (status === 'loading' || (status === 'authenticated' && threadsState === 'loading')) {
    return (
      <p role="status" className="text-sm text-stone-600 dark:text-stone-300">
        {t('loading')}
      </p>
    );
  }
  if (status === 'guest') {
    return (
      <div className="rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950 px-4 py-6 text-center">
        <p className="text-sm font-medium text-amber-900 dark:text-amber-200">{t('loginRequired')}</p>
        <Link
          href="/login"
          className="mt-4 inline-flex min-h-11 items-center rounded-lg bg-stone-900 dark:bg-stone-100 px-4 text-sm font-medium text-white dark:text-stone-900 hover:bg-stone-800 dark:hover:bg-stone-300"
        >
          {t('toLogin')}
        </Link>
      </div>
    );
  }
  if (threadsState === 'error') {
    return (
      <p role="alert" className="rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950 px-3 py-2 text-sm text-red-800 dark:text-red-200">
        {t('loadError')}
      </p>
    );
  }
  if (threads.length === 0) {
    return (
      <div className="rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 px-4 py-10 text-center">
        <p className="text-sm font-medium text-stone-900 dark:text-stone-100">{t('threadsEmpty')}</p>
        <p className="mt-1 text-sm text-stone-600 dark:text-stone-300">{t('threadsEmptyHint')}</p>
        <Link
          href="/"
          className="mt-4 inline-flex min-h-11 items-center rounded-lg bg-stone-900 dark:bg-stone-100 px-4 text-sm font-medium text-white dark:text-stone-900 hover:bg-stone-800 dark:hover:bg-stone-300"
        >
          {t('browseCatalog')}
        </Link>
      </div>
    );
  }

  const activeThread = threads.find((thread) => thread.id === activeThreadId) ?? null;

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]">
      <ChatThreadList
        threads={threads}
        activeThreadId={activeThreadId}
        onSelect={setActiveThreadId}
      />
      <section className="flex min-w-0 flex-col gap-3 rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 p-3 sm:p-4">
        {activeThread === null ? (
          <p className="text-sm text-stone-600 dark:text-stone-300">{t('selectThread')}</p>
        ) : (
          <>
            <header className="border-b border-stone-200 dark:border-stone-800 pb-2">
              <h2 className="text-base font-semibold text-stone-900 dark:text-stone-100">
                {activeThread.counterpart_name}
              </h2>
              <p className="text-xs text-stone-500 dark:text-stone-400">{activeThread.shop_name}</p>
            </header>
            <div className="flex max-h-[26rem] flex-col gap-3 overflow-y-auto">
              <ChatMessageFeed
                messages={messages}
                state={feedState}
                currentUserId={user === null ? null : user.id}
                flagPendingId={flagPendingId}
                onFlag={handleFlag}
              />
            </div>
            {flagError && (
              <p role="alert" className="text-xs text-red-700 dark:text-red-300">
                {t('flagError')}
              </p>
            )}
            <ChatComposer disabled={false} onSend={handleSend} onAttach={handleAttach} />
          </>
        )}
      </section>
    </div>
  );
}
