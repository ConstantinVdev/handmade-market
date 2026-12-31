'use client';

import {useEffect, useState} from 'react';
import {useTranslations} from 'next-intl';
import {trackAnalyticsEvent} from '@/lib/analytics';

interface ProductShareProps {
  productId: number;
  title: string;
  imageUrl?: string;
}

type ShareStatus = 'idle' | 'copied' | 'failed';

const BUTTON_STYLES =
  'inline-flex min-h-11 items-center justify-center rounded-lg border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-900 px-3 text-sm font-medium text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800';

function currentUrl(): string {
  return typeof window === 'undefined' ? '' : window.location.href;
}

export function ProductShare({productId, title, imageUrl}: ProductShareProps) {
  const t = useTranslations('Product');
  const [canNativeShare, setCanNativeShare] = useState(false);
  const [status, setStatus] = useState<ShareStatus>('idle');

  useEffect(() => {
    setCanNativeShare(typeof navigator !== 'undefined' && typeof navigator.share === 'function');
  }, []);

  const reportShare = () => {
    void trackAnalyticsEvent(productId, 'share');
  };

  const handleNativeShare = async () => {
    const url = currentUrl();
    if (url === '') {
      return;
    }
    try {
      await navigator.share({title, url});
      reportShare();
    } catch {
      // The visitor dismissed the native share sheet.
    }
  };

  const handleExternalShare = (build: (url: string) => string) => {
    const url = currentUrl();
    if (url === '') {
      return;
    }
    reportShare();
    window.open(build(url), '_blank', 'noopener,noreferrer');
  };

  const handleEmailShare = () => {
    const url = currentUrl();
    if (url === '') {
      return;
    }
    reportShare();
    const subject = encodeURIComponent(t('shareEmailSubject', {title}));
    const body = encodeURIComponent(t('shareEmailBody', {title, url}));
    window.location.href = `mailto:?subject=${subject}&body=${body}`;
  };

  const handleCopyLink = async () => {
    const url = currentUrl();
    if (url === '') {
      return;
    }
    try {
      await navigator.clipboard.writeText(url);
      reportShare();
      setStatus('copied');
    } catch {
      setStatus('failed');
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium text-stone-700 dark:text-stone-200">{t('shareTitle')}</span>
        {canNativeShare && (
          <button type="button" onClick={() => void handleNativeShare()} className={BUTTON_STYLES}>
            {t('shareNative')}
          </button>
        )}
        <button
          type="button"
          onClick={() =>
            handleExternalShare(
              (url) =>
                `https://pinterest.com/pin/create/button/?url=${encodeURIComponent(url)}&description=${encodeURIComponent(title)}${
                  imageUrl === undefined ? '' : `&media=${encodeURIComponent(imageUrl)}`
                }`
            )
          }
          className={BUTTON_STYLES}
        >
          {t('sharePinterest')}
        </button>
        <button
          type="button"
          onClick={() =>
            handleExternalShare((url) => `https://wa.me/?text=${encodeURIComponent(`${title} ${url}`)}`)
          }
          className={BUTTON_STYLES}
        >
          {t('shareWhatsApp')}
        </button>
        <button type="button" onClick={handleEmailShare} className={BUTTON_STYLES}>
          {t('shareEmail')}
        </button>
        <button type="button" onClick={() => void handleCopyLink()} className={BUTTON_STYLES}>
          {t('shareCopy')}
        </button>
      </div>
      {status === 'copied' && (
        <p role="status" className="text-xs font-medium text-emerald-700 dark:text-emerald-300">
          {t('shareCopied')}
        </p>
      )}
      {status === 'failed' && (
        <p role="alert" className="text-xs font-medium text-red-700 dark:text-red-300">
          {t('shareFailed')}
        </p>
      )}
    </div>
  );
}
