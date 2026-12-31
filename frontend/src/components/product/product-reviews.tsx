'use client';

import {useEffect, useState} from 'react';
import {useLocale, useTranslations} from 'next-intl';
import {fetchProductReviews, type ProductReview} from '@/lib/reviews-account';

type LoadState = 'loading' | 'ready' | 'error';

interface ProductReviewsProps {
  slug: string;
}

function formatDate(value: string, locale: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return new Intl.DateTimeFormat(locale, {dateStyle: 'medium'}).format(date);
}

function Stars({rating}: {rating: number}) {
  const filled = '★'.repeat(Math.max(rating, 0));
  const empty = '☆'.repeat(Math.max(5 - rating, 0));
  return (
    <span aria-hidden="true" className="text-sm tracking-tight text-amber-600 dark:text-amber-400">
      {filled}
      {empty}
    </span>
  );
}

export function ProductReviews({slug}: ProductReviewsProps) {
  const t = useTranslations('Reviews');
  const locale = useLocale();
  const [reviews, setReviews] = useState<ProductReview[]>([]);
  const [average, setAverage] = useState<number | null>(null);
  const [count, setCount] = useState(0);
  const [state, setState] = useState<LoadState>('loading');

  useEffect(() => {
    let cancelled = false;
    setState('loading');
    fetchProductReviews(slug).then(
      (result) => {
        if (!cancelled) {
          setReviews(result.reviews);
          setAverage(result.average_rating);
          setCount(result.reviews_count);
          setState('ready');
        }
      },
      () => {
        if (!cancelled) {
          setState('error');
        }
      }
    );
    return () => {
      cancelled = true;
    };
  }, [slug]);

  const averageLabel =
    average === null ? t('empty') : `${average.toFixed(1)} / 5 · ${t('count', {count})}`;

  return (
    <section
      aria-label={t('title')}
      className="rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 p-4"
    >
      <h2 className="text-base font-semibold text-stone-900 dark:text-stone-100">{t('title')}</h2>
      {state === 'loading' && (
        <p role="status" className="mt-2 text-sm text-stone-600 dark:text-stone-300">
          {t('loading')}
        </p>
      )}
      {state === 'error' && (
        <p role="alert" className="mt-2 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950 px-3 py-2 text-sm text-red-800 dark:text-red-200">
          {t('loadError')}
        </p>
      )}
      {state === 'ready' && (
        <>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Stars rating={average === null ? 0 : Math.round(average)} />
            <span className="text-sm text-stone-700 dark:text-stone-200">
              {t('average')}: {averageLabel}
            </span>
          </div>
          {reviews.length === 0 ? (
            <p className="mt-2 text-sm text-stone-600 dark:text-stone-300">{t('empty')}</p>
          ) : (
            <ul className="mt-3 flex flex-col divide-y divide-stone-100 dark:divide-stone-800">
              {reviews.map((review) => (
                <li key={review.id} className="flex flex-col gap-1 py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Stars rating={review.rating} />
                    <span className="text-xs font-medium text-emerald-800 dark:text-emerald-200">{t('verified')}</span>
                    <span className="text-xs text-stone-500 dark:text-stone-400">
                      {review.author_label} · {formatDate(review.created_at, locale)}
                    </span>
                  </div>
                  {review.comment !== '' && (
                    <p className="whitespace-pre-line text-sm text-stone-700 dark:text-stone-200">{review.comment}</p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
