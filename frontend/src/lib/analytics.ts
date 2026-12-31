import {getApiBaseUrl} from '@/lib/api';
import {hasAnalyticsConsent} from '@/lib/cookie-consent';

export type AnalyticsEventType = 'view_item' | 'add_to_cart' | 'share';

export function canLoadExternalTrackers(): boolean {
  return hasAnalyticsConsent();
}

/**
 * Fire-and-forget event write to the first-party analytics endpoint.
 * Returns true when the backend accepted the event; failures never bubble up to the UI.
 */
export async function trackAnalyticsEvent(
  productId: number,
  eventType: AnalyticsEventType
): Promise<boolean> {
  try {
    const response = await fetch(`${getApiBaseUrl()}/api/analytics/events`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({product_id: productId, event_type: eventType}),
      keepalive: true,
      cache: 'no-store'
    });
    return response.ok;
  } catch {
    return false;
  }
}
