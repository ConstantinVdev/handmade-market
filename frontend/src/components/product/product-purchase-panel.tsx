'use client';

import {useState} from 'react';
import {useLocale, useTranslations} from 'next-intl';
import {DiscountPrice} from '@/components/catalog/discount-price';
import {ContactMakerButton} from '@/components/product/contact-maker-button';
import {Link} from '@/i18n/navigation';
import {trackAnalyticsEvent} from '@/lib/analytics';
import {formatDisplayPrice} from '@/lib/currency';
import {pickLocalized, type Product, type ProductVariant} from '@/lib/products';
import {useCart} from '@/lib/use-cart';
import {useCurrency} from '@/lib/use-currency';

type AttributeLabelKey = 'attrSize' | 'attrColor' | 'attrMaterial';

const ATTRIBUTE_LABELS: Record<string, AttributeLabelKey> = {
  size: 'attrSize',
  color: 'attrColor',
  material: 'attrMaterial'
};

function defaultVariant(product: Product): ProductVariant | null {
  if (product.variants.length === 0) {
    return null;
  }
  return product.variants.find((variant) => variant.is_default) ?? product.variants[0] ?? null;
}

interface ProductPurchasePanelProps {
  product: Product;
}

export function ProductPurchasePanel({product}: ProductPurchasePanelProps) {
  const t = useTranslations('Product');
  const locale = useLocale();
  const {currency, rates} = useCurrency();
  const {items, add} = useCart();
  const [selectedId, setSelectedId] = useState<number | null>(
    () => defaultVariant(product)?.id ?? null
  );
  const [added, setAdded] = useState(false);

  const selected =
    product.variants.find((variant) => variant.id === selectedId) ?? defaultVariant(product);
  const price = selected?.price ?? product.price;
  const stock = selected?.stock ?? product.stock;
  const sku = selected?.sku ?? null;
  const isSoldOut = stock <= 0;
  const hasChoices = product.variants.length > 1;
  const inCart = items.find((item) => item.variantId === selected?.id)?.quantity ?? 0;
  const remaining = Math.max(stock - inCart, 0);
  const canAddToCart = selected !== null && stock > 0 && remaining > 0;

  const handleAddToCart = () => {
    if (selected === null || !canAddToCart) {
      return;
    }
    add({variantId: selected.id, productId: product.id, quantity: 1, maxStock: stock});
    setAdded(true);
    void trackAnalyticsEvent(product.id, 'add_to_cart');
  };

  const attributeText = (variant: ProductVariant): string =>
    Object.entries(variant.attributes)
      .map(([key, value]) => {
        const labelKey = ATTRIBUTE_LABELS[key.trim().toLowerCase()];
        return `${labelKey === undefined ? key : t(labelKey)}: ${value}`;
      })
      .join(' · ');

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <DiscountPrice
          price={selected?.effective_price ?? price}
          originalPrice={selected?.original_price ?? product.original_price}
          discountPercent={selected?.discount_percent ?? product.discount_percent}
          size="lg"
        />
        {isSoldOut ? (
          <span className="rounded-full border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950 px-3 py-1 text-xs font-medium text-rose-800 dark:text-rose-200">
            {t('soldOut')}
          </span>
        ) : (
          <span className="rounded-full border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950 px-3 py-1 text-xs font-medium text-emerald-800 dark:text-emerald-200">
            {t('inStock')}
          </span>
        )}
        {product.is_unique && (
          <span className="rounded-full border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 px-3 py-1 text-xs font-medium text-stone-700 dark:text-stone-200">
            {t('uniqueItem')}
          </span>
        )}
      </div>

      {hasChoices && (
        <div
          role="radiogroup"
          aria-label={t('variantSelectLabel')}
          className="flex flex-col gap-2"
        >
          <span className="text-sm font-medium text-stone-700 dark:text-stone-200">{t('variantSelectLabel')}</span>
          {product.variants.map((variant) => {
            const isActive = selected !== null && selected.id === variant.id;
            const label = pickLocalized(variant.title, locale) || `#${variant.id}`;
            const attributes = attributeText(variant);
            return (
              <button
                key={variant.id}
                type="button"
                role="radio"
                aria-checked={isActive}
                onClick={() => {
                  setSelectedId(variant.id);
                  setAdded(false);
                }}
                className={`flex min-h-11 flex-col items-start gap-0.5 rounded-lg border px-3 py-2 text-left text-sm ${
                  isActive
                    ? 'border-stone-900 dark:border-stone-100 bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900'
                    : 'border-stone-300 dark:border-stone-700 bg-white dark:bg-stone-900 text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800'
                }`}
              >
                <span className="font-medium">{label}</span>
                {attributes !== '' && <span className="text-xs opacity-80">{attributes}</span>}
                <span className="text-xs opacity-80">
                  {formatDisplayPrice(variant.effective_price ?? variant.price, currency, rates, locale)} ·{' '}
                  {t('stockCount', {count: variant.stock})}
                </span>
              </button>
            );
          })}
        </div>
      )}

      <p className="text-xs text-stone-500 dark:text-stone-400">
        {t('stockCount', {count: stock})}
        {sku !== null && sku !== '' && (
          <>
            {' · '}
            {t('variantSkuLabel')}: <span className="font-mono">{sku}</span>
          </>
        )}
      </p>

      <div className="flex flex-col gap-2">
        <button
          type="button"
          onClick={handleAddToCart}
          disabled={!canAddToCart}
          className="min-h-11 rounded-lg bg-stone-900 dark:bg-stone-100 px-4 text-sm font-medium text-white dark:text-stone-900 hover:bg-stone-800 dark:hover:bg-stone-300 disabled:cursor-not-allowed disabled:bg-stone-300 dark:disabled:bg-stone-700"
        >
          {t('addToCart')}
        </button>
        {added && (
          <p role="status" className="flex flex-wrap items-center gap-2 text-sm text-emerald-800 dark:text-emerald-200">
            {t('addedToCart')}
            <Link href="/cart" className="font-medium underline hover:no-underline">
              {t('goToCart')}
            </Link>
          </p>
        )}
        {!added && selected !== null && stock > 0 && remaining === 0 && (
          <p className="text-xs text-stone-600 dark:text-stone-300">{t('cartLimitReached')}</p>
        )}
      </div>

      <ContactMakerButton product={product} />
    </div>
  );
}
