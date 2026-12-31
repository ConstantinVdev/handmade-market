import {hasLocale} from 'next-intl';
import {getRequestConfig} from 'next-intl/server';
import type messages from '../../messages/en.json';
import {routing} from './routing';

type Messages = typeof messages;

export default getRequestConfig(async ({requestLocale}) => {
  const requested = await requestLocale;
  const locale = hasLocale(routing.locales, requested) ? requested : routing.defaultLocale;
  const loaded = (await import(`../../messages/${locale}.json`)) as {default: Messages};

  return {
    locale,
    messages: loaded.default
  };
});
