import type {MetadataRoute} from 'next';
import {routing} from '@/i18n/routing';
import {fetchProducts} from '@/lib/products';
import {getSiteUrl} from '@/lib/seo';

const PRODUCT_PAGE_LIMIT = 100;

interface ProductSlugEntry {
  slug: string;
  updatedAt: string;
}

async function loadPublishedProductSlugs(): Promise<ProductSlugEntry[]> {
  try {
    const page = await fetchProducts({limit: PRODUCT_PAGE_LIMIT});
    return page.items.map((product) => ({slug: product.slug, updatedAt: product.updated_at}));
  } catch {
    // A sitemap must still build when the API is unreachable (offline build, CI without backend)
    return [];
  }
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const siteUrl = getSiteUrl();
  const products = await loadPublishedProductSlugs();
  const entries: MetadataRoute.Sitemap = [];

  for (const locale of routing.locales) {
    entries.push({url: `${siteUrl}/${locale}`, changeFrequency: 'daily', priority: 1});
    for (const product of products) {
      entries.push({
        url: `${siteUrl}/${locale}/products/${product.slug}`,
        lastModified: product.updatedAt,
        changeFrequency: 'weekly',
        priority: 0.7
      });
    }
  }
  return entries;
}
