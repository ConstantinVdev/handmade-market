'use client';

import {useEffect, useState} from 'react';
import {useLocale, useTranslations} from 'next-intl';
import {Link, usePathname, useRouter} from '@/i18n/navigation';
import {routing} from '@/i18n/routing';
import {canManageShop, logoutSession} from '@/lib/auth';
import {CHAT_UNREAD_POLL_INTERVAL_MS, fetchChatThreads} from '@/lib/chat';
import {DISPLAY_CURRENCIES} from '@/lib/currency';
import {applyTheme, readStoredTheme, THEMES} from '@/lib/theme';
import {useAuthSession} from '@/lib/use-auth-session';
import {useCart} from '@/lib/use-cart';
import {useCurrency} from '@/lib/use-currency';
import {useTheme} from '@/lib/use-theme';

const LOCALE_LABELS: Record<(typeof routing.locales)[number], string> = {
  en: 'EN',
  de: 'DE'
};

const NAV_LINK_STYLES = 'rounded-md px-2 py-2 text-sm font-medium text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800 hover:text-stone-900 dark:hover:text-stone-100';
const NAV_BUTTON_STYLES = 'min-h-11 rounded-lg border border-stone-300 dark:border-stone-700 px-3 text-sm font-medium text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800';

export function Header() {
  const t = useTranslations('Header');
  const locale = useLocale();
  const pathname = usePathname();
  const router = useRouter();
  const {user, status} = useAuthSession();
  const {itemCount} = useCart();
  const {currency, setCurrency} = useCurrency();
  const {theme, setTheme} = useTheme();
  const [unreadMessages, setUnreadMessages] = useState(0);

  // The locale layout no longer ships an inline init script, so the stored theme is painted after mount.
  useEffect(() => {
    applyTheme(readStoredTheme());
  }, []);

  useEffect(() => {
    if (status !== 'authenticated') {
      setUnreadMessages(0);
      return;
    }
    let cancelled = false;
    const loadUnread = async () => {
      try {
        const inbox = await fetchChatThreads();
        if (!cancelled) {
          setUnreadMessages(inbox.total_unread);
        }
      } catch {
        // A failed badge refresh must not disturb navigation.
      }
    };
    void loadUnread();
    const timer = window.setInterval(() => {
      void loadUnread();
    }, CHAT_UNREAD_POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [status]);

  const handleLogout = async () => {
    await logoutSession();
    router.push('/');
  };

  return (
    <header className="border-b border-stone-200 dark:border-stone-800 bg-white dark:bg-stone-900">
      <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 py-3 sm:px-6">
        <Link
          href="/"
          className="order-1 truncate text-base font-semibold tracking-tight text-stone-900 dark:text-stone-100 sm:text-lg"
        >
          {t('brand')}
        </Link>
        <nav
          aria-label={t('mainNavLabel')}
          className="order-3 flex w-full flex-wrap items-center gap-1 sm:order-2 sm:w-auto"
        >
          <Link href="/" className={NAV_LINK_STYLES}>
            {t('catalog')}
          </Link>
          <Link href="/wishlist" className={NAV_LINK_STYLES}>
            {t('wishlist')}
          </Link>
          <Link
            href="/cart"
            aria-label={t('cartCount', {count: itemCount})}
            className={NAV_LINK_STYLES}
          >
            {t('cart')}
            {itemCount > 0 && (
              <span className="ml-1 inline-flex min-w-5 items-center justify-center rounded-full bg-stone-900 dark:bg-stone-100 px-1.5 text-xs font-semibold text-white dark:text-stone-900">
                {itemCount}
              </span>
            )}
          </Link>
          {status === 'authenticated' && (
            <>
              <Link href="/orders" className={NAV_LINK_STYLES}>
                {t('myOrders')}
              </Link>
              <Link
                href="/messages"
                aria-label={
                  unreadMessages > 0 ? t('messagesUnread', {count: unreadMessages}) : t('messages')
                }
                className={NAV_LINK_STYLES}
              >
                {t('messages')}
                {unreadMessages > 0 && (
                  <span className="ml-1 inline-flex min-w-5 items-center justify-center rounded-full bg-rose-600 px-1.5 text-xs font-semibold text-white">
                    {unreadMessages}
                  </span>
                )}
              </Link>
              <Link href="/account" className={NAV_LINK_STYLES}>
                {t('account')}
              </Link>
            </>
          )}
          {status === 'authenticated' && user !== null && canManageShop(user) && (
            <>
              <Link href="/master/products" className={NAV_LINK_STYLES}>
                {t('myProducts')}
              </Link>
              <Link href="/master/orders" className={NAV_LINK_STYLES}>
                {t('masterOrders')}
              </Link>
            </>
          )}
          {status === 'authenticated' && user !== null && user.role === 'superadmin' && (
            <Link href="/admin" className={NAV_LINK_STYLES}>
              {t('adminPanel')}
            </Link>
          )}
        </nav>
        <nav aria-label={t('languageSwitcherLabel')} className="order-2 flex shrink-0 items-center gap-1 sm:order-3">
          {routing.locales.map((option) => {
            const isActive = option === locale;
            return (
              <Link
                key={option}
                href={pathname}
                locale={option}
                aria-current={isActive ? 'page' : undefined}
                className={`rounded-md px-2 py-1 text-sm font-medium ${
                  isActive
                    ? 'bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900'
                    : 'text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800 hover:text-stone-900 dark:hover:text-stone-100'
                }`}
              >
                {LOCALE_LABELS[option]}
              </Link>
            );
          })}
        </nav>
        <nav
          aria-label={t('currencySwitcherLabel')}
          title={t('currencyHint')}
          className="order-2 flex shrink-0 items-center gap-1 sm:order-3"
        >
          {DISPLAY_CURRENCIES.map((option) => {
            const isActive = option === currency;
            return (
              <button
                key={option}
                type="button"
                aria-pressed={isActive}
                onClick={() => setCurrency(option)}
                className={`min-h-9 rounded-md px-1.5 py-1 text-xs font-medium ${
                  isActive
                    ? 'bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900'
                    : 'text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800 hover:text-stone-900 dark:hover:text-stone-100'
                }`}
              >
                {option}
              </button>
            );
          })}
          <span className="hidden pl-1 text-xs text-stone-500 dark:text-stone-400 lg:inline">{t('currencyHint')}</span>
        </nav>
        <nav
          aria-label={t('themeToggleLabel')}
          title={t('themeToggleLabel')}
          className="order-2 flex shrink-0 items-center gap-1 sm:order-3"
        >
          {THEMES.map((option) => {
            const isActive = option === theme;
            return (
              <button
                key={option}
                type="button"
                aria-pressed={isActive}
                onClick={() => setTheme(option)}
                className={`min-h-9 rounded-md px-1.5 py-1 text-xs font-medium ${
                  isActive
                    ? 'bg-stone-900 text-white dark:bg-stone-100 dark:text-stone-900'
                    : 'text-stone-600 hover:bg-stone-100 hover:text-stone-900 dark:text-stone-300 dark:hover:bg-stone-800 dark:hover:text-stone-100'
                }`}
              >
                {option === 'dark' ? t('themeDark') : t('themeLight')}
              </button>
            );
          })}
        </nav>
        <nav
          aria-label={t('authNavLabel')}
          className="order-4 flex w-full flex-wrap items-center gap-2 sm:w-auto sm:justify-end"
        >
          {status === 'authenticated' && user !== null && (
            <>
              <span className="max-w-[9rem] truncate text-sm text-stone-600 dark:text-stone-300 sm:max-w-[14rem]">{user.email}</span>
              {canManageShop(user) && (
                <Link href="/master/shop" className={NAV_LINK_STYLES}>
                  {t('myShop')}
                </Link>
              )}
              <button type="button" onClick={handleLogout} className={NAV_BUTTON_STYLES}>
                {t('logout')}
              </button>
            </>
          )}
          {status === 'guest' && (
            <>
              <Link href="/login" className={NAV_LINK_STYLES}>
                {t('login')}
              </Link>
              <Link
                href="/register"
                className="min-h-11 rounded-lg bg-stone-900 dark:bg-stone-100 px-4 text-sm font-medium text-white dark:text-stone-900 hover:bg-stone-800 dark:hover:bg-stone-300"
              >
                {t('register')}
              </Link>
            </>
          )}
        </nav>
      </div>
    </header>
  );
}
