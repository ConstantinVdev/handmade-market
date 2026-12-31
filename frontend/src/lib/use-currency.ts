'use client';

import {useCallback, useEffect, useState, useSyncExternalStore} from 'react';
import {
  DEFAULT_RATES,
  fetchCurrencyRates,
  readStoredCurrency,
  storeCurrency,
  subscribeToCurrency,
  type CurrencyRates,
  type DisplayCurrency
} from '@/lib/currency';

export interface CurrencyController {
  currency: DisplayCurrency;
  rates: CurrencyRates;
  setCurrency: (currency: DisplayCurrency) => void;
}

const SERVER_CURRENCY: DisplayCurrency = 'EUR';
const getServerSnapshot = (): DisplayCurrency => SERVER_CURRENCY;

export function useCurrency(): CurrencyController {
  const currency = useSyncExternalStore(subscribeToCurrency, readStoredCurrency, getServerSnapshot);
  const [rates, setRates] = useState<CurrencyRates>(DEFAULT_RATES);

  useEffect(() => {
    const controller = new AbortController();
    void fetchCurrencyRates(controller.signal).then((loaded) => {
      if (!controller.signal.aborted) {
        setRates(loaded);
      }
    });
    return () => controller.abort();
  }, []);

  const setCurrency = useCallback((next: DisplayCurrency) => {
    storeCurrency(next);
  }, []);

  return {currency, rates, setCurrency};
}
