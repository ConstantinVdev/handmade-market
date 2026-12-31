'use client';

import {useEffect, useState} from 'react';
import {useTranslations} from 'next-intl';
import {useWishlist} from '@/lib/use-wishlist';

interface LikeButtonProps {
  productId: number;
  likesCount: number;
  variant?: 'card' | 'page';
}

const BUTTON_STYLES =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border px-3 text-sm font-medium disabled:opacity-60';
const LIKED_STYLES = 'border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950 text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-900';
const IDLE_STYLES = 'border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-900 text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800';

function HeartIcon({filled}: {filled: boolean}) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className="h-4 w-4"
      fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth={1.8}
    >
      <path d="M12 20.5 4.7 13.4a4.7 4.7 0 0 1 0-6.7 4.8 4.8 0 0 1 6.8 0l.5.5.5-.5a4.8 4.8 0 0 1 6.8 0 4.7 4.7 0 0 1 0 6.7Z" />
    </svg>
  );
}

export function LikeButton({productId, likesCount, variant = 'card'}: LikeButtonProps) {
  const t = useTranslations('Catalog');
  const tProduct = useTranslations('Product');
  const {ids, toggle} = useWishlist();
  const [likes, setLikes] = useState(likesCount);
  const [isPending, setIsPending] = useState(false);
  const liked = ids.includes(productId);

  useEffect(() => {
    setLikes(likesCount);
  }, [likesCount]);

  const handleClick = async () => {
    setIsPending(true);
    const result = await toggle(productId);
    setIsPending(false);
    if (result === null) {
      return;
    }
    setLikes((current) =>
      result.likes_count === null ? Math.max(current + (result.liked ? 1 : -1), 0) : result.likes_count
    );
  };

  return (
    <button
      type="button"
      onClick={() => void handleClick()}
      disabled={isPending}
      aria-pressed={liked}
      aria-label={liked ? t('likeRemove') : t('likeAdd')}
      className={`${BUTTON_STYLES} ${liked ? LIKED_STYLES : IDLE_STYLES} ${
        variant === 'page' ? 'px-4' : ''
      }`}
    >
      <HeartIcon filled={liked} />
      {variant === 'page' && <span>{liked ? tProduct('liked') : tProduct('like')}</span>}
      <span aria-hidden="true" className="text-xs text-stone-500 dark:text-stone-400">
        {t('likesCount', {count: likes})}
      </span>
    </button>
  );
}
