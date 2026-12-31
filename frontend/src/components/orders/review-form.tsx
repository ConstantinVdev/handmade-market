'use client';

import {useState, type FormEvent} from 'react';
import {useTranslations} from 'next-intl';
import {
  MAX_REVIEW_COMMENT_LENGTH,
  MAX_REVIEW_RATING,
  MIN_REVIEW_RATING,
  ReviewsAccountApiError,
  createVerifiedReview
} from '@/lib/reviews-account';

export interface ReviewProduct {
  id: number;
  label: string;
}

type ReviewErrorKey = 'invalidRating' | 'duplicate' | 'notAllowed' | 'error';

interface ReviewFormProps {
  subOrderId: number;
  products: ReviewProduct[];
  onSubmitted: () => void;
  onCancel: () => void;
}

const RATINGS: readonly number[] = [1, 2, 3, 4, 5];

export function ReviewForm({subOrderId, products, onSubmitted, onCancel}: ReviewFormProps) {
  const t = useTranslations('Reviews');
  const [productId, setProductId] = useState<number | null>(products[0]?.id ?? null);
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorKey, setErrorKey] = useState<ReviewErrorKey | null>(null);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (productId === null || rating < MIN_REVIEW_RATING || rating > MAX_REVIEW_RATING) {
      setErrorKey('invalidRating');
      return;
    }
    setSubmitting(true);
    setErrorKey(null);
    try {
      await createVerifiedReview(subOrderId, {productId, rating, comment: comment.trim()});
      onSubmitted();
    } catch (failure) {
      if (failure instanceof ReviewsAccountApiError && failure.status === 409) {
        const detail = failure.detail.toLowerCase();
        setErrorKey(detail.includes('already') ? 'duplicate' : 'notAllowed');
      } else if (failure instanceof ReviewsAccountApiError && failure.status === 422) {
        setErrorKey('invalidRating');
      } else {
        setErrorKey('error');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-3 border-t border-stone-100 dark:border-stone-800 px-3 py-3">
      <h4 className="text-sm font-medium text-stone-900 dark:text-stone-100">{t('formTitle')}</h4>

      {products.length > 1 && (
        <label className="flex flex-col gap-1 text-xs font-medium text-stone-700 dark:text-stone-200">
          {t('title')}
          <select
            value={productId === null ? '' : String(productId)}
            onChange={(event) => setProductId(Number.parseInt(event.target.value, 10))}
            className="min-h-11 rounded-lg border border-stone-300 dark:border-stone-700 px-3 text-sm text-stone-900 dark:text-stone-100"
          >
            {products.map((product) => (
              <option key={product.id} value={product.id}>
                {product.label}
              </option>
            ))}
          </select>
        </label>
      )}

      <div role="group" aria-label={t('ratingLabel')} className="flex flex-wrap gap-1">
        {RATINGS.map((value) => (
          <button
            key={value}
            type="button"
            aria-label={t('starAria', {value})}
            aria-pressed={rating === value}
            onClick={() => setRating(value)}
            className={`min-h-11 min-w-11 rounded-lg border text-lg ${
              value <= rating
                ? 'border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950 text-amber-700 dark:text-amber-300'
                : 'border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-900 text-stone-400 dark:text-stone-500 hover:bg-stone-100 dark:hover:bg-stone-800'
            }`}
          >
            ★
          </button>
        ))}
      </div>

      <label className="flex flex-col gap-1 text-xs font-medium text-stone-700 dark:text-stone-200">
        {t('commentLabel')}
        <textarea
          value={comment}
          rows={3}
          maxLength={MAX_REVIEW_COMMENT_LENGTH}
          onChange={(event) => setComment(event.target.value)}
          placeholder={t('commentPlaceholder')}
          className="w-full rounded-lg border border-stone-300 dark:border-stone-700 px-3 py-2 text-sm text-stone-900 dark:text-stone-100"
        />
      </label>

      {errorKey !== null && (
        <p role="alert" className="text-xs text-red-700 dark:text-red-300">
          {t(errorKey)}
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        <button
          type="submit"
          disabled={submitting}
          className="min-h-11 rounded-lg bg-stone-900 dark:bg-stone-100 px-4 text-sm font-medium text-white dark:text-stone-900 hover:bg-stone-800 dark:hover:bg-stone-300 disabled:opacity-60"
        >
          {submitting ? t('submitting') : t('submit')}
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="min-h-11 rounded-lg border border-stone-300 dark:border-stone-700 px-3 text-sm font-medium text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800"
        >
          {t('cancel')}
        </button>
      </div>
    </form>
  );
}
