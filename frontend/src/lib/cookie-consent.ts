export type CookieConsentChoice = 'all' | 'essential';

export const COOKIE_CONSENT_STORAGE_KEY = 'handmade-market.cookie-consent';

export function readCookieConsent(): CookieConsentChoice | null {
  if (typeof window === 'undefined') {
    return null;
  }
  try {
    const stored = window.localStorage.getItem(COOKIE_CONSENT_STORAGE_KEY);
    return stored === 'all' || stored === 'essential' ? stored : null;
  } catch {
    return null;
  }
}

export function storeCookieConsent(choice: CookieConsentChoice): void {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    window.localStorage.setItem(COOKIE_CONSENT_STORAGE_KEY, choice);
  } catch {
    // Storage can be blocked (private mode); the banner simply reappears next visit.
  }
}

export function hasAnalyticsConsent(): boolean {
  // External trackers may only start after an explicit "Accept all" choice.
  return readCookieConsent() === 'all';
}
