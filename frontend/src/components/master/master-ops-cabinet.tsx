'use client';

import {useState} from 'react';
import {useTranslations} from 'next-intl';
import {MasterAnalyticsPanel} from '@/components/master/master-analytics-panel';
import {MasterCouponsPanel} from '@/components/master/master-coupons-panel';
import {MasterFinancePanel} from '@/components/master/master-finance-panel';
import {MasterOrdersPanel} from '@/components/master/master-orders-panel';
import {Link} from '@/i18n/navigation';
import {canManageShop} from '@/lib/auth';
import {useAuthSession} from '@/lib/use-auth-session';

type MasterTab = 'orders' | 'finance' | 'analytics' | 'coupons';

const TABS: readonly MasterTab[] = ['orders', 'finance', 'analytics', 'coupons'];

const TAB_LABELS: Record<MasterTab, 'tabOrders' | 'tabFinance' | 'tabAnalytics' | 'tabCoupons'> = {
  orders: 'tabOrders',
  finance: 'tabFinance',
  analytics: 'tabAnalytics',
  coupons: 'tabCoupons'
};

const ACTIVE_TAB_STYLES = 'min-h-11 rounded-lg bg-stone-900 dark:bg-stone-100 px-3 text-sm font-medium text-white dark:text-stone-900';
const IDLE_TAB_STYLES =
  'min-h-11 rounded-lg border border-stone-300 dark:border-stone-700 px-3 text-sm font-medium text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800';

export function MasterOpsCabinet() {
  const t = useTranslations('MasterOps');
  const {user, status} = useAuthSession();
  const [tab, setTab] = useState<MasterTab>('orders');

  if (status === 'loading') {
    return (
      <p role="status" className="text-sm text-stone-600 dark:text-stone-300">
        {t('loading')}
      </p>
    );
  }
  if (status === 'guest' || user === null) {
    return (
      <div>
        <p className="text-sm text-stone-700 dark:text-stone-200">{t('loginRequired')}</p>
        <Link
          href="/login"
          className="mt-4 inline-flex min-h-11 items-center rounded-lg bg-stone-900 dark:bg-stone-100 px-4 text-sm font-medium text-white dark:text-stone-900 hover:bg-stone-800 dark:hover:bg-stone-300"
        >
          {t('toLogin')}
        </Link>
      </div>
    );
  }
  if (!canManageShop(user)) {
    return (
      <p role="alert" className="rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950 px-3 py-2 text-sm text-amber-900 dark:text-amber-200">
        {t('accessDenied')}
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div role="tablist" aria-label={t('title')} className="flex flex-wrap gap-2">
        {TABS.map((option) => (
          <button
            key={option}
            type="button"
            role="tab"
            aria-selected={tab === option}
            onClick={() => setTab(option)}
            className={tab === option ? ACTIVE_TAB_STYLES : IDLE_TAB_STYLES}
          >
            {t(TAB_LABELS[option])}
          </button>
        ))}
      </div>
      <div role="tabpanel">
        {tab === 'orders' && <MasterOrdersPanel />}
        {tab === 'finance' && <MasterFinancePanel />}
        {tab === 'analytics' && <MasterAnalyticsPanel />}
        {tab === 'coupons' && <MasterCouponsPanel />}
      </div>
    </div>
  );
}
