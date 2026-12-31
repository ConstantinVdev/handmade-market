import {getApiBaseUrl} from '@/lib/api';

export type DisplayCurrency = 'EUR' | 'USD';

export interface CurrencyRates {
  EUR: string;
  USD: string;
}

export const CURRENCY_STORAGE_KEY = 'handmade-market.display-currency';
export const CURRENCY_CHANGED_EVENT = 'handmade-market:currency-changed';
export const DEFAULT_USD_PER_EUR = '1.08';
export const DEFAULT_RATES: CurrencyRates = {EUR: '1.00', USD: DEFAULT_USD_PER_EUR};
export const DISPLAY_CURRENCIES: readonly DisplayCurrency[] = ['EUR', 'USD'];

const INTL_LOCALES: Record<string, string> = {en: 'en-US', de: 'de-DE'};

let cachedRates: CurrencyRates | null = null;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function getStorage(): Storage | null {
  if (typeof window === 'undefined') {
    return null;
  }
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function normalizeCurrency(value: unknown): DisplayCurrency {
  return value === 'USD' ? 'USD' : 'EUR';
}

export function readStoredCurrency(): DisplayCurrency {
  const storage = getStorage();
  if (storage === null) {
    return 'EUR';
  }
  try {
    return normalizeCurrency(storage.getItem(CURRENCY_STORAGE_KEY)?.trim().toUpperCase());
  } catch {
    return 'EUR';
  }
}

export function storeCurrency(currency: DisplayCurrency): DisplayCurrency {
  const normalized = normalizeCurrency(currency);
  const storage = getStorage();
  if (storage !== null) {
    try {
      storage.setItem(CURRENCY_STORAGE_KEY, normalized);
    } catch {
      // Blocked storage (private mode) keeps the choice for this page only.
    }
  }
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new Event(CURRENCY_CHANGED_EVENT));
  }
  return normalized;
}

export function subscribeToCurrency(listener: () => void): () => void {
  if (typeof window === 'undefined') {
    return () => undefined;
  }
  const handleStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === CURRENCY_STORAGE_KEY) {
      listener();
    }
  };
  window.addEventListener(CURRENCY_CHANGED_EVENT, listener);
  window.addEventListener('storage', handleStorage);
  return () => {
    window.removeEventListener(CURRENCY_CHANGED_EVENT, listener);
    window.removeEventListener('storage', handleStorage);
  };
}

export function parseCurrencyRates(payload: unknown): CurrencyRates | null {
  if (!isRecord(payload) || !isRecord(payload.rates)) {
    return null;
  }
  const usd = payload.rates.USD;
  const eur = payload.rates.EUR;
  const usdValue = typeof usd === 'string' || typeof usd === 'number' ? Number(usd) : Number.NaN;
  const eurValue = typeof eur === 'string' || typeof eur === 'number' ? Number(eur) : Number.NaN;
  if (!Number.isFinite(usdValue) || usdValue <= 0 || !Number.isFinite(eurValue) || eurValue <= 0) {
    return null;
  }
  return {EUR: '1.00', USD: String(usd)};
}

// Rates come from the public storefront config; a failed call never blocks price rendering.
export async function fetchCurrencyRates(signal?: AbortSignal): Promise<CurrencyRates> {
  if (cachedRates !== null) {
    return cachedRates;
  }
  try {
    const response = await fetch(`${getApiBaseUrl()}/api/config/public`, {signal, cache: 'no-store'});
    if (!response.ok) {
      return DEFAULT_RATES;
    }
    const parsed = parseCurrencyRates((await response.json()) as unknown);
    if (parsed === null) {
      return DEFAULT_RATES;
    }
    cachedRates = parsed;
    return parsed;
  } catch {
    return DEFAULT_RATES;
  }
}

export function resetCurrencyRatesCache(): void {
  cachedRates = null;
}

function intlLocale(locale: string): string {
  const normalized = locale.trim().toLowerCase();
  const base = normalized.split(/[-_]/)[0] ?? 'en';
  return INTL_LOCALES[normalized] ?? INTL_LOCALES[base] ?? 'en-US';
}

export function formatMoneyAmount(amount: number, currency: DisplayCurrency, locale: string): string {
  return new Intl.NumberFormat(intlLocale(locale), {style: 'currency', currency}).format(amount);
}

export function convertEurAmount(
  eurAmount: number,
  currency: DisplayCurrency,
  rates: CurrencyRates
): number | null {
  if (!Number.isFinite(eurAmount)) {
    return null;
  }
  if (currency === 'EUR') {
    return eurAmount;
  }
  const rate = Number(rates.USD);
  if (!Number.isFinite(rate) || rate <= 0) {
    return null;
  }
  return Math.round(eurAmount * rate * 100) / 100;
}

// USD shows the converted amount next to the charged EUR amount for checkout transparency.
export function formatDisplayPrice(
  eurAmount: string,
  currency: DisplayCurrency,
  rates: CurrencyRates,
  locale: string
): string {
  const amount = Number(eurAmount);
  if (!Number.isFinite(amount)) {
    return eurAmount;
  }
  const eurText = formatMoneyAmount(amount, 'EUR', locale);
  if (currency === 'EUR') {
    return eurText;
  }
  const converted = convertEurAmount(amount, 'USD', rates);
  if (converted === null) {
    return eurText;
  }
  return `${formatMoneyAmount(converted, 'USD', locale)} (${eurText})`;
}
