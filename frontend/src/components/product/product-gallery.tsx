'use client';

import {useState} from 'react';
import {useTranslations} from 'next-intl';
import {resolveMediaUrl, type ProductImage} from '@/lib/products';

interface ProductGalleryProps {
  images: ProductImage[];
  title: string;
}

export function ProductGallery({images, title}: ProductGalleryProps) {
  const t = useTranslations('Product');
  const [activeIndex, setActiveIndex] = useState(0);

  if (images.length === 0) {
    return (
      <div className="flex aspect-square w-full items-center justify-center rounded-xl border border-stone-200 dark:border-stone-800 bg-stone-100 dark:bg-stone-800 px-4 text-center text-sm text-stone-400 dark:text-stone-500">
        {t('galleryLabel')}
      </div>
    );
  }

  const active = images[Math.min(activeIndex, images.length - 1)];
  const hasThumbnails = images.length > 1;

  return (
    <div role="group" aria-label={t('galleryLabel')} className="flex flex-col gap-3">
      <div className="overflow-hidden rounded-xl border border-stone-200 dark:border-stone-800 bg-stone-100 dark:bg-stone-800">
        <img
          src={resolveMediaUrl(active.full_url)}
          alt={t('photoAlt', {title})}
          className="aspect-square w-full object-cover"
        />
      </div>
      {hasThumbnails && (
        <ul className="grid grid-cols-4 gap-2 sm:grid-cols-5">
          {images.map((image, index) => (
            <li key={image.id}>
              <button
                type="button"
                onClick={() => setActiveIndex(index)}
                aria-current={index === activeIndex ? 'true' : undefined}
                aria-label={t('photoAlt', {title})}
                className={`block w-full overflow-hidden rounded-lg border-2 ${
                  index === activeIndex ? 'border-stone-900 dark:border-stone-100' : 'border-transparent hover:border-stone-300 dark:hover:border-stone-600'
                }`}
              >
                <img
                  src={resolveMediaUrl(image.thumb_url)}
                  alt=""
                  className="aspect-square w-full object-cover"
                />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
