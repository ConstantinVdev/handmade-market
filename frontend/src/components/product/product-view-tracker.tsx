'use client';

import {useEffect} from 'react';
import {trackAnalyticsEvent} from '@/lib/analytics';
import {recordRecentlyViewedId} from '@/lib/client-lists';
import {recordProductView} from '@/lib/products';

interface ProductViewTrackerProps {
  productId: number;
  slug: string;
}

// Keeps the view counter honest when React re-runs effects in development.
const recordedSlugs = new Set<string>();

export function ProductViewTracker({productId, slug}: ProductViewTrackerProps) {
  useEffect(() => {
    recordRecentlyViewedId(productId);
    if (recordedSlugs.has(slug)) {
      return;
    }
    recordedSlugs.add(slug);
    void recordProductView(slug).catch(() => undefined);
    void trackAnalyticsEvent(productId, 'view_item');
  }, [productId, slug]);

  return null;
}
