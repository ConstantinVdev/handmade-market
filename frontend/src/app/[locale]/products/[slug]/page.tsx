import type {Metadata} from 'next';
import {cache} from 'react';
import {hasLocale} from 'next-intl';
import {getTranslations, setRequestLocale} from 'next-intl/server';
import {notFound} from 'next/navigation';
import {LikeButton} from '@/components/catalog/like-button';
import {ProductGallery} from '@/components/product/product-gallery';
import {ProductPurchasePanel} from '@/components/product/product-purchase-panel';
import {ProductReviews} from '@/components/product/product-reviews';
import {ProductShare} from '@/components/product/product-share';
import {ProductViewTracker} from '@/components/product/product-view-tracker';
import {RecentlyViewed} from '@/components/product/recently-viewed';
import {Link} from '@/i18n/navigation';
import {routing} from '@/i18n/routing';
import {fetchProductBySlug, pickLocalized, resolveMediaUrl, type Product} from '@/lib/products';

type ProductPageProps = {
  params: Promise<{locale: string; slug: string}>;
};

type AppLocale = (typeof routing.locales)[number];

interface ProductLoadResult {
  product: Product | null;
  failed: boolean;
}

const loadProduct = cache(async (slug: string): Promise<ProductLoadResult> => {
  try {
    return {product: await fetchProductBySlug(slug), failed: false};
  } catch {
    return {product: null, failed: true};
  }
});

function safeLocale(locale: string): AppLocale {
  return hasLocale(routing.locales, locale) ? locale : routing.defaultLocale;
}

export async function generateMetadata({params}: ProductPageProps): Promise<Metadata> {
  const {locale: rawLocale, slug} = await params;
  const locale = safeLocale(rawLocale);
  const t = await getTranslations({locale, namespace: 'Product'});
  const {product} = await loadProduct(slug);
  if (product === null) {
    return {title: t('notFoundTitle')};
  }
  const title = pickLocalized(product.title, locale) || product.slug;
  const description = pickLocalized(product.description, locale) || title;
  const cover = product.images[0];
  const images = cover === undefined ? [] : [{url: resolveMediaUrl(cover.full_url), alt: title}];

  return {
    title: `${title} — ${product.shop_name}`,
    description,
    openGraph: {type: 'website', siteName: 'Handmade Market', title, description, images},
    twitter: {card: 'summary_large_image', title, description, images: images.map((image) => image.url)}
  };
}

function buildJsonLd(
  product: Product,
  title: string,
  description: string,
  images: string[],
  isSoldOut: boolean
): string {
  const data = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: title,
    description: description === '' ? title : description,
    image: images,
    sku: `product-${product.id}`,
    brand: {'@type': 'Brand', name: product.shop_name},
    offers: {
      '@type': 'Offer',
      price: product.price,
      priceCurrency: 'EUR',
      availability: isSoldOut ? 'https://schema.org/OutOfStock' : 'https://schema.org/InStock',
      seller: {'@type': 'Organization', name: product.shop_name}
    }
  };
  return JSON.stringify(data).replace(/</g, '\\u003c');
}

export default async function ProductPage({params}: ProductPageProps) {
  const {locale: rawLocale, slug} = await params;
  const locale = safeLocale(rawLocale);
  setRequestLocale(locale);
  const t = await getTranslations('Product');
  const {product, failed} = await loadProduct(slug);

  if (failed) {
    return (
      <section className="mx-auto w-full max-w-3xl px-4 py-10 sm:px-6 sm:py-16">
        <p role="alert" className="rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950 px-3 py-2 text-sm text-red-800 dark:text-red-200">
          {t('loadError')}
        </p>
        <Link href="/" className="mt-4 inline-flex min-h-11 items-center text-sm font-medium text-stone-900 dark:text-stone-100 hover:underline">
          {t('backToCatalog')}
        </Link>
      </section>
    );
  }
  if (product === null) {
    notFound();
  }

  const title = pickLocalized(product.title, locale) || product.slug;
  const description = pickLocalized(product.description, locale);
  const images = [...product.images].sort((left, right) => left.position - right.position);
  const isSoldOut = product.stock <= 0;
  const imageUrls = images.map((image) => resolveMediaUrl(image.full_url));
  const jsonLd = buildJsonLd(product, title, description, imageUrls, isSoldOut);
  const coverUrl = imageUrls[0];

  return (
    <article className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6 sm:py-12">
      <Link href="/" className="text-sm text-stone-600 dark:text-stone-300 hover:underline">
        ← {t('backToCatalog')}
      </Link>

      <div className="mt-4 grid grid-cols-1 gap-6 lg:grid-cols-2 lg:gap-10">
        <ProductGallery images={images} title={title} />

        <div className="flex flex-col gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-stone-900 dark:text-stone-100 sm:text-3xl">{title}</h1>
            <p className="mt-1 text-sm text-stone-600 dark:text-stone-300">
              {t('shopLabel')}: {product.shop_name}
            </p>
          </div>

          <ProductPurchasePanel product={product} />

          <p className="text-xs text-stone-500 dark:text-stone-400">
            {t('viewsCount', {count: product.views_count})}
          </p>

          <div className="flex flex-wrap items-start gap-3">
            <LikeButton productId={product.id} likesCount={product.likes_count} variant="page" />
          </div>

          <ProductShare productId={product.id} title={title} imageUrl={coverUrl} />

          {description !== '' && (
            <section className="rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900 p-4">
              <h2 className="text-base font-semibold text-stone-900 dark:text-stone-100">{t('descriptionTitle')}</h2>
              <p className="mt-2 whitespace-pre-line text-sm text-stone-700 dark:text-stone-200">{description}</p>
            </section>
          )}
        </div>
      </div>

      <div className="mt-8">
        <ProductReviews slug={product.slug} />
      </div>

      <RecentlyViewed excludeProductId={product.id} />
      <ProductViewTracker productId={product.id} slug={product.slug} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{__html: jsonLd}} />
    </article>
  );
}
