'use client';

import {useState} from 'react';
import {useTranslations} from 'next-intl';
import {Link, useRouter} from '@/i18n/navigation';
import {ChatApiError, openOrGetThread} from '@/lib/chat';
import type {Product} from '@/lib/products';

type ContactErrorKey = 'login' | 'ownShop' | 'generic';

interface ContactMakerButtonProps {
  product: Product;
}

export function ContactMakerButton({product}: ContactMakerButtonProps) {
  const t = useTranslations('Product');
  const tHeader = useTranslations('Header');
  const router = useRouter();
  const [opening, setOpening] = useState(false);
  const [errorKey, setErrorKey] = useState<ContactErrorKey | null>(null);

  const handleClick = async () => {
    if (opening) {
      return;
    }
    setOpening(true);
    setErrorKey(null);
    try {
      const thread = await openOrGetThread({shopSlug: product.shop_slug, productId: product.id});
      router.push(`/messages?thread=${thread.id}`);
    } catch (failure) {
      if (failure instanceof ChatApiError && failure.status === 401) {
        setErrorKey('login');
      } else if (failure instanceof ChatApiError && failure.status === 403) {
        setErrorKey('ownShop');
      } else {
        setErrorKey('generic');
      }
    } finally {
      setOpening(false);
    }
  };

  return (
    <div className="flex flex-col gap-1">
      <button
        type="button"
        onClick={handleClick}
        disabled={opening}
        className="min-h-11 rounded-lg border border-stone-300 dark:border-stone-700 px-4 text-sm font-medium text-stone-800 dark:text-stone-100 hover:bg-stone-100 dark:hover:bg-stone-800 disabled:cursor-not-allowed disabled:opacity-60"
      >
        {opening ? t('contactMakerOpening') : t('contactMaker')}
      </button>
      {errorKey === 'login' && (
        <p role="alert" className="text-xs text-stone-600 dark:text-stone-300">
          {t('contactMakerLogin')}{' '}
          <Link href="/login" className="font-medium text-stone-900 dark:text-stone-100 underline">
            {tHeader('login')}
          </Link>
        </p>
      )}
      {errorKey === 'ownShop' && (
        <p role="alert" className="text-xs text-stone-600 dark:text-stone-300">
          {t('contactMakerOwnShop')}
        </p>
      )}
      {errorKey === 'generic' && (
        <p role="alert" className="text-xs text-red-700 dark:text-red-300">
          {t('contactMakerError')}
        </p>
      )}
    </div>
  );
}
