import type {MetadataRoute} from 'next';
import {getSiteUrl} from '@/lib/seo';

const PRIVATE_PATHS = [
  '/*/admin',
  '/*/master',
  '/*/cart',
  '/*/orders',
  '/*/messages',
  '/*/account'
];

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{userAgent: '*', allow: '/', disallow: PRIVATE_PATHS}],
    sitemap: `${getSiteUrl()}/sitemap.xml`
  };
}
