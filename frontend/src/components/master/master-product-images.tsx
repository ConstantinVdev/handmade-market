'use client';

import {useState} from 'react';
import {useTranslations} from 'next-intl';
import {
  ProductApiError,
  deleteProductImage,
  resolveMediaUrl,
  uploadProductImage,
  type Product
} from '@/lib/products';

interface MasterProductImagesProps {
  product: Product;
  onChanged: (product: Product) => void;
}

type ImageErrorKey = 'imageRejected' | 'imageTooLarge' | 'genericError' | null;

function mapImageError(error: unknown): ImageErrorKey {
  if (error instanceof ProductApiError) {
    if (error.status === 413) {
      return 'imageTooLarge';
    }
    if (error.status === 400 || error.status === 409) {
      return 'imageRejected';
    }
  }
  return 'genericError';
}

export function MasterProductImages({product, onChanged}: MasterProductImagesProps) {
  const t = useTranslations('MasterProducts');
  const [isUploading, setIsUploading] = useState(false);
  const [errorKey, setErrorKey] = useState<ImageErrorKey>(null);

  const handleUpload = async (file: File) => {
    setErrorKey(null);
    setIsUploading(true);
    try {
      const image = await uploadProductImage(product.id, file);
      onChanged({...product, images: [...product.images, image]});
    } catch (error) {
      setErrorKey(mapImageError(error));
    } finally {
      setIsUploading(false);
    }
  };

  const handleRemove = async (imageId: number) => {
    setErrorKey(null);
    try {
      await deleteProductImage(product.id, imageId);
      onChanged({...product, images: product.images.filter((image) => image.id !== imageId)});
    } catch {
      setErrorKey('genericError');
    }
  };

  return (
    <section className="flex flex-col gap-3 border-t border-stone-200 dark:border-stone-800 pt-5">
      <h3 className="text-sm font-semibold text-stone-900 dark:text-stone-100">{t('imagesTitle')}</h3>
      <p className="text-xs text-stone-500 dark:text-stone-400">{t('imagesHint')}</p>

      {product.images.length === 0 ? (
        <p className="text-sm text-stone-600 dark:text-stone-300">{t('imagesEmpty')}</p>
      ) : (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {product.images.map((image) => (
            <li key={image.id} className="flex flex-col gap-2">
              <img
                src={resolveMediaUrl(image.thumb_url)}
                alt=""
                className="aspect-square w-full rounded-lg object-cover"
              />
              <button
                type="button"
                onClick={() => void handleRemove(image.id)}
                className="min-h-11 rounded-lg border border-stone-300 dark:border-stone-700 px-2 text-xs font-medium text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800"
              >
                {t('removeImage')}
              </button>
            </li>
          ))}
        </ul>
      )}

      <label className="flex flex-col gap-1 text-sm font-medium text-stone-700 dark:text-stone-200">
        {t('upload')}
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp"
          disabled={isUploading}
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file !== undefined) {
              void handleUpload(file);
            }
          }}
          className="text-sm font-normal text-stone-700 dark:text-stone-200"
        />
      </label>
      {isUploading && (
        <p role="status" className="text-sm text-stone-600 dark:text-stone-300">
          {t('uploading')}
        </p>
      )}
      {errorKey !== null && (
        <p role="alert" className="rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950 px-3 py-2 text-sm text-red-800 dark:text-red-200">
          {t(errorKey)}
        </p>
      )}
    </section>
  );
}
