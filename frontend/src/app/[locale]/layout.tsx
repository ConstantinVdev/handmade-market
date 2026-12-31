import type {Metadata} from 'next';
import type {ReactNode} from 'react';
import {NextIntlClientProvider, hasLocale} from 'next-intl';
import {getTranslations, setRequestLocale} from 'next-intl/server';
import {notFound} from 'next/navigation';
import {CookieBanner} from '@/components/cookie-banner';
import {Header} from '@/components/header';
import {routing} from '@/i18n/routing';
import './globals.css';

type LocaleLayoutProps = {
  children: ReactNode;
  params: Promise<{locale: string}>;
};

export function generateStaticParams() {
  return routing.locales.map((locale) => ({locale}));
}

export async function generateMetadata({params}: Omit<LocaleLayoutProps, 'children'>): Promise<Metadata> {
  const {locale} = await params;
  const safeLocale = hasLocale(routing.locales, locale) ? locale : routing.defaultLocale;
  const t = await getTranslations({locale: safeLocale, namespace: 'Metadata'});

  return {
    title: t('title'),
    description: t('description'),
    manifest: '/manifest.json'
  };
}

export default async function LocaleLayout({children, params}: LocaleLayoutProps) {
  const {locale} = await params;
  if (!hasLocale(routing.locales, locale)) {
    notFound();
  }
  setRequestLocale(locale);

  return (
    <html lang={locale} className="h-full" suppressHydrationWarning>
      <body className="flex min-h-full flex-col bg-stone-50 dark:bg-stone-950 text-stone-900 dark:text-stone-100 antialiased">
        <NextIntlClientProvider>
          <Header />
          <main className="flex-1">{children}</main>
          <CookieBanner />
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
