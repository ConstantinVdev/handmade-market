'use client';

import {useState} from 'react';
import {useLocale, useTranslations} from 'next-intl';
import {Link} from '@/i18n/navigation';
import {DiscountPrice} from '@/components/catalog/discount-price';
import {LikeButton} from '@/components/catalog/like-button';
import {trackAnalyticsEvent} from '@/lib/analytics';
import {pickLocalized, resolveMediaUrl, type Product, type ProductVariant} from '@/lib/products';
import {useCart} from '@/lib/use-cart';

interface ProductCardProps {
  product: Product;
}

const ADD_BUTTON_STYLES =
  'inline-flex min-h-10 min-w-0 flex-1 items-center justify-center truncate rounded-lg border px-2 text-sm font-medium disabled:cursor-not-allowed';
const SOLD_OUT_BUTTON_STYLES =
  'inline-flex min-h-10 w-full items-center justify-center rounded-lg border px-3 text-sm font-medium disabled:cursor-not-allowed';
const PRIMARY_ACTION_STYLES =
  'border-stone-900 dark:border-stone-100 bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 hover:bg-stone-800 dark:hover:bg-white';
const LOCKED_ACTION_STYLES =
  'border-stone-200 dark:border-stone-800 bg-stone-100 dark:bg-stone-800 text-stone-400 dark:text-stone-500';
const STEPPER_STYLES =
  'flex min-h-10 shrink-0 items-center gap-1 rounded-lg border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-900 px-1';
const STEPPER_BUTTON_STYLES =
  'inline-flex h-8 w-8 items-center justify-center rounded-md text-base font-medium text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800 disabled:cursor-not-allowed disabled:text-stone-300 dark:disabled:text-stone-600';
const VARIANT_SELECT_STYLES =
  'min-h-9 w-full min-w-0 rounded-lg border border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-900 px-2 text-xs text-stone-700 dark:text-stone-200';

function defaultVariant(product: Product): ProductVariant | undefined {
  return (
    product.variants.find((variant) => variant.is_default) ??
    product.variants.find((variant) => variant.stock > 0) ??
    product.variants[0]
  );
}

export function ProductCard({product}: ProductCardProps) {
  const t = useTranslations('Catalog');
  const tProduct = useTranslations('Product');
  const tCart = useTranslations('Cart');
  const locale = useLocale();
  const {items, add} = useCart();
  const title = pickLocalized(product.title, locale) || product.slug;
  const cover = product.images[0];
  const productHref = `/products/${product.slug}`;
  const [selectedId, setSelectedId] = useState<number | null>(
    () => defaultVariant(product)?.id ?? null
  );
  const [selectedQty, setSelectedQty] = useState(1);
  const variant =
    product.variants.find((candidate) => candidate.id === selectedId) ?? defaultVariant(product);
  const price =
    variant?.effective_price ?? variant?.price ?? product.effective_price ?? product.price;
  const isSoldOut = variant === undefined || variant.stock <= 0;
  const inCartQty =
    variant === undefined ? 0 : items.find((item) => item.variantId === variant.id)?.quantity ?? 0;
  const remainingStock = variant === undefined ? 0 : Math.max(variant.stock - inCartQty, 0);
  // The local counter can never ask for more than the variant still has available.
  const quantity = Math.min(selectedQty, Math.max(remainingStock, 1));

  const handleAdd = () => {
    if (variant === undefined || remainingStock <= 0) {
      return;
    }
    add({
      variantId: variant.id,
      productId: product.id,
      quantity,
      maxStock: variant.stock
    });
    void trackAnalyticsEvent(product.id, 'add_to_cart');
    setSelectedQty(1);
  };

  const renderPurchaseRow = () => {
    if (isSoldOut) {
      return (
        <button
          type="button"
          disabled
          className={`${SOLD_OUT_BUTTON_STYLES} ${LOCKED_ACTION_STYLES}`}
        >
          {tProduct('soldOut')}
        </button>
      );
    }
    const stockExhausted = remainingStock <= 0;
    return (
      <div className="flex items-center gap-2">
        <div className={STEPPER_STYLES}>
          <button
            type="button"
            aria-label={tCart('decreaseQuantity')}
            disabled={quantity <= 1}
            onClick={() => setSelectedQty(Math.max(quantity - 1, 1))}
            className={STEPPER_BUTTON_STYLES}
          >
            −
          </button>
          <span className="min-w-6 text-center text-sm font-semibold text-stone-900 dark:text-stone-100">
            {quantity}
          </span>
          <button
            type="button"
            aria-label={tCart('increaseQuantity')}
            disabled={quantity >= remainingStock}
            onClick={() => setSelectedQty(quantity + 1)}
            className={STEPPER_BUTTON_STYLES}
          >
            +
          </button>
        </div>
        <button
          type="button"
          onClick={handleAdd}
          disabled={stockExhausted}
          className={`${ADD_BUTTON_STYLES} ${
            stockExhausted ? LOCKED_ACTION_STYLES : PRIMARY_ACTION_STYLES
          }`}
        >
          {tProduct('addToCart')}
        </button>
      </div>
    );
  };

  return (
    <article className="flex h-full flex-col overflow-hidden rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900">
      <Link href={productHref} className="block aspect-square overflow-hidden bg-stone-100 dark:bg-stone-800">
        {cover === undefined ? (
          <span className="flex h-full w-full items-center justify-center px-3 text-center text-xs text-stone-400 dark:text-stone-500">
            {t('noPhoto')}
          </span>
        ) : (
          <img
            src={resolveMediaUrl(cover.thumb_url)}
            alt={title}
            loading="lazy"
            className="h-full w-full object-cover"
          />
        )}
      </Link>
      <div className="flex flex-1 flex-col gap-1 p-3">
        <div className="flex items-start justify-between gap-2">
          <Link
            href={productHref}
            className="line-clamp-2 min-w-0 flex-1 text-sm font-medium text-stone-900 dark:text-stone-100 hover:underline"
          >
            {title}
          </Link>
          <LikeButton productId={product.id} likesCount={product.likes_count} />
        </div>
        <p className="truncate text-xs text-stone-500 dark:text-stone-400">{product.shop_name}</p>
        <div className="mt-auto flex flex-col gap-2 pt-3">
          {product.variants.length > 1 && variant !== undefined && (
            <select
              aria-label={tProduct('variantSelectLabel')}
              value={variant.id}
              onChange={(event) => {
                setSelectedId(Number(event.target.value));
                setSelectedQty(1);
              }}
              className={VARIANT_SELECT_STYLES}
            >
              {product.variants.map((option) => (
                <option key={option.id} value={option.id}>
                  {pickLocalized(option.title, locale) || `#${option.id}`}
                </option>
              ))}
            </select>
          )}
          <DiscountPrice
            price={price}
            originalPrice={variant?.original_price ?? product.original_price}
            discountPercent={variant?.discount_percent ?? product.discount_percent}
          />
          {renderPurchaseRow()}
        </div>
      </div>
    </article>
  );
}
